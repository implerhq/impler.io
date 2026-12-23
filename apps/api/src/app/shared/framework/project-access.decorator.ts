import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { UserRolesEnum } from '@impler/shared';
import { JwtAuthGuard } from './auth.guard';
import { ALLOWED_ROLES_KEY, DENIED_ROLES_KEY } from './project-access.constants';

// Login + project ownership check, with optional team-role rules; API keys and project owners skip the role rules.
export const ProjectAccess = ({
  allowRoles = [],
  denyRoles = [],
}: { allowRoles?: UserRolesEnum[]; denyRoles?: UserRolesEnum[] } = {}) =>
  applyDecorators(
    UseGuards(JwtAuthGuard),
    SetMetadata(ALLOWED_ROLES_KEY, allowRoles),
    SetMetadata(DENIED_ROLES_KEY, denyRoles)
  );

export const AdminAccess = () => ProjectAccess({ allowRoles: [UserRolesEnum.ADMIN] });

export const NoFinanceAccess = () => ProjectAccess({ denyRoles: [UserRolesEnum.FINANCE] });
