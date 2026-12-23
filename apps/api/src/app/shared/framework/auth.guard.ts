import * as crypto from 'crypto';
import {
  ExecutionContext,
  Injectable,
  CanActivate,
  UnauthorizedException,
  ForbiddenException,
  Inject,
  forwardRef,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_KEY_NAME, IJwtPayload, UserRolesEnum } from '@impler/shared';
import {
  ColumnRepository,
  EnvironmentRepository,
  ProjectInvitationRepository,
  TemplateRepository,
  UploadRepository,
  UserJobRepository,
} from '@impler/dal';
import { CONSTANTS } from '@shared/constants';
import { AuthService } from 'app/auth/services/auth.service';
import { AuthGuard } from '@nestjs/passport';
import { JwtService } from '@nestjs/jwt';
import { ALLOWED_ROLES_KEY, DENIED_ROLES_KEY } from './project-access.constants';

@Injectable()
export class APIKeyGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();

    const authorizationHeader = request.headers[ACCESS_KEY_NAME];
    const API_KEY =
      process.env[String(ACCESS_KEY_NAME).toLowerCase()] || process.env[String(ACCESS_KEY_NAME).toUpperCase()];

    if (API_KEY && authorizationHeader) {
      // Use timing-safe comparison to prevent timing attacks
      const apiKeyBuf = Buffer.from(API_KEY);
      const headerBuf = Buffer.from(String(authorizationHeader));
      if (apiKeyBuf.length !== headerBuf.length || !crypto.timingSafeEqual(apiKeyBuf, headerBuf)) {
        throw new UnauthorizedException();
      }
    } else if (API_KEY && !authorizationHeader) {
      throw new UnauthorizedException();
    }

    return true;
  }
}

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    @Inject(forwardRef(() => AuthService)) private authService: AuthService,
    private jwtService: JwtService,
    private reflector: Reflector,
    private environmentRepository: EnvironmentRepository,
    private templateRepository: TemplateRepository,
    private uploadRepository: UploadRepository,
    private columnRepository: ColumnRepository,
    private userJobRepository: UserJobRepository,
    private projectInvitationRepository: ProjectInvitationRepository
  ) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    // Class and route guards both see the handler's role rules, so the first run has already checked everything.
    if (req.projectAccess) return true;

    let access: IProjectAccess;
    if (req.headers && req.headers[ACCESS_KEY_NAME]) {
      const accessKey = req.headers[ACCESS_KEY_NAME];

      const environment = await this.authService.apiKeyAuthenticate(
        accessKey,
        req.headers.origin || req.headers.referer
      );
      const keyProjectId = String(environment?._projectId);
      access = { isApiKey: true, projectIds: [keyProjectId], activeProjectId: keyProjectId, memberByProjectId: {} };
    } else if (req.cookies && req.cookies[CONSTANTS.AUTH_COOKIE_NAME]) {
      let payload: IJwtPayload;
      try {
        payload = await this.jwtService.verifyAsync(req.cookies[CONSTANTS.AUTH_COOKIE_NAME].replace('Bearer ', ''), {
          secret: process.env.JWT_SECRET as string,
        });
      } catch (err) {
        this.logger.warn(`JWT verification failed: ${err.message}`);
        throw new UnauthorizedException('Invalid or expired token');
      }
      access = await this.getUserAccess(payload);
    } else {
      throw new UnauthorizedException();
    }

    req.projectAccess = access;
    await this.assertProjectAccess({ context, req, access });

    return true;
  }

  // Projects the logged-in user belongs to, with their team role in each.
  private async getUserAccess(payload: IJwtPayload): Promise<IProjectAccess> {
    const environments = await this.environmentRepository.find(
      { 'apiKeys._userId': payload?._id },
      '_projectId apiKeys'
    );
    const memberByProjectId: IProjectAccess['memberByProjectId'] = {};
    for (const environment of environments) {
      const member = environment?.apiKeys?.find((apiKey) => String(apiKey?._userId) === String(payload?._id));
      if (member) {
        memberByProjectId[String(environment?._projectId)] = { role: member?.role, isOwner: !!member?.isOwner };
      }
    }

    return {
      isApiKey: false,
      projectIds: Object.keys(memberByProjectId),
      activeProjectId: payload?._projectId ? String(payload._projectId) : undefined,
      memberByProjectId,
    };
  }

  // Every id the request names must belong to the caller's projects; unknown ids keep the route's own not-found error.
  private async assertProjectAccess({
    context,
    req,
    access,
  }: {
    context: ExecutionContext;
    req: any;
    access: IProjectAccess;
  }) {
    const params = req?.params || {};
    const query = req?.query || {};
    const body = req?.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    // Storage keys start with the upload or template id they belong to, e.g. `<uploadId>/uploaded.csv`.
    const storageKeyOwnerId = typeof body?.key === 'string' ? body.key.split('/')[0] : undefined;

    const requestedProjectIds = getMongoIds([params?.projectId, body?._projectId, body?.projectId, query?.projectId]);
    const templateIds = getMongoIds([params?.templateId, body?.templateId, query?.templateId, storageKeyOwnerId]);
    const uploadIds = getMongoIds([params?.uploadId, storageKeyOwnerId]);
    const columnIds = getMongoIds([params?.columnId]);
    const jobIds = getMongoIds([params?.jobId]);
    const invitationIds = getMongoIds([params?.invitationId]);

    const [uploads, columns, userJobs, invitations] = await Promise.all([
      uploadIds.length ? this.uploadRepository.find({ _id: { $in: uploadIds } }, '_templateId') : [],
      columnIds.length ? this.columnRepository.find({ _id: { $in: columnIds } }, '_templateId') : [],
      jobIds.length ? this.userJobRepository.find({ _id: { $in: jobIds } }, '_templateId') : [],
      invitationIds.length ? this.projectInvitationRepository.find({ _id: { $in: invitationIds } }, '_projectId') : [],
    ]);
    for (const resource of [...uploads, ...columns, ...userJobs]) {
      if (resource?._templateId) templateIds.push(String(resource._templateId));
    }
    for (const invitation of invitations) {
      if (invitation?._projectId) requestedProjectIds.push(String(invitation._projectId));
    }

    const uniqueTemplateIds = Array.from(new Set(templateIds));
    const templates = uniqueTemplateIds.length
      ? await this.templateRepository.find({ _id: { $in: uniqueTemplateIds } }, '_projectId')
      : [];
    for (const template of templates) {
      if (template?._projectId) requestedProjectIds.push(String(template._projectId));
    }

    const allowedProjectIds = new Set(access?.projectIds);
    const hasForeignProject = requestedProjectIds.some((projectId) => !allowedProjectIds.has(projectId));
    if (hasForeignProject) throw new ForbiddenException('You do not have access to this resource');

    this.assertRole({ context, access, projectId: requestedProjectIds[0] || access?.activeProjectId });
  }

  // Team roles as the web portal applies them; API keys and project owners are never limited.
  private assertRole({
    context,
    access,
    projectId,
  }: {
    context: ExecutionContext;
    access: IProjectAccess;
    projectId?: string;
  }) {
    const deniedRoles = this.reflector.getAllAndOverride<UserRolesEnum[]>(DENIED_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const allowedRoles = this.reflector.getAllAndOverride<UserRolesEnum[]>(ALLOWED_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const hasRoleRule = !!deniedRoles?.length || !!allowedRoles?.length;
    if (access?.isApiKey || !hasRoleRule) return;

    const member = projectId ? access?.memberByProjectId?.[projectId] : undefined;
    if (!member) throw new ForbiddenException('You do not have access to this resource');
    if (member.isOwner) return;

    const isDenied = !!deniedRoles?.includes(member.role as UserRolesEnum);
    const isNotAllowed = !!allowedRoles?.length && !allowedRoles.includes(member.role as UserRolesEnum);
    if (isDenied || isNotAllowed) throw new ForbiddenException('Your role does not allow this action');
  }
}

export interface IProjectAccess {
  isApiKey: boolean;
  projectIds: string[];
  activeProjectId?: string;
  memberByProjectId: Record<string, { role?: string; isOwner: boolean }>;
}

const MONGO_ID_PATTERN = /^[a-f\d]{24}$/i;

function getMongoIds(values: unknown[]): string[] {
  return values.filter((value) => typeof value === 'string' && MONGO_ID_PATTERN.test(value)) as string[];
}

@Injectable()
export class WebAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();

    if (req.cookies && req.cookies[CONSTANTS.AUTH_COOKIE_NAME]) {
      return true;
    }

    throw new UnauthorizedException();
  }
}

@Injectable()
export class WidgetAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();

    if (req.headers[ACCESS_KEY_NAME]) {
      return true;
    }

    throw new UnauthorizedException();
  }
}
