import './config';

import * as Sentry from '@sentry/node';
import * as bodyParser from 'body-parser';
import * as compression from 'compression';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import * as cookieParser from 'cookie-parser';
import { SentryFilter } from './app/shared/filters/exception.filter';
import { ExpressAdapter } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { INestApplication, Logger } from '@nestjs/common';
import { AppValidationPipe } from './app/shared/framework/app-validation.pipe';

import { AppModule } from './app.module';
import { ACCESS_KEY_NAME } from '@impler/shared';
import { validateEnv } from './config/env-validator';

validateEnv();

const extendedBodySizeRoutes = [
  '/v1/template/:templateId/sample',
  '/v1/upload/:templateId',
  '/v1/common/valid',
  '/v1/template/:templateId/columns',
  // the review grid saves up to 125 edited rows per request; wide templates pass the default 100kb body limit
  '/v1/review/:uploadId/records',
];

export async function bootstrap(expressApp?): Promise<INestApplication> {
  let app;
  if (expressApp) {
    app = await NestFactory.create(AppModule, new ExpressAdapter(expressApp));
  } else {
    app = await NestFactory.create(AppModule);
  }

  // Remove X-Powered-By header to avoid fingerprinting
  app.getHttpAdapter().getInstance().disable('x-powered-by');

  app.enableCors(corsOptionsDelegate);
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(
    new AppValidationPipe({
      transform: true,
      /*
       * Strip unknown properties so they never reach business logic, but do
       * not reject the request outright: clients (e.g. the web app) echo back
       * full entities including server-managed fields like `_id`.
       */
      whitelist: true,
    })
  );

  app.use(cookieParser());
  app.use(extendedBodySizeRoutes, bodyParser.json({ limit: '20mb' }));
  app.use(extendedBodySizeRoutes, bodyParser.urlencoded({ limit: '20mb', extended: true }));
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));

  app.use(compression());

  // Rate limiting middleware (in-memory, per-IP)
  const rateLimitStore = new Map<string, { count: number; resetTime: number }>();
  const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
  const RATE_LIMIT_MAX = 200; // 200 requests per minute per IP
  const AUTH_RATE_LIMIT_MAX = 20; // 20 auth requests per minute per IP

  // Clean up expired entries periodically
  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of rateLimitStore) {
      if (now > value.resetTime) rateLimitStore.delete(key);
    }
  }, RATE_LIMIT_WINDOW_MS);

  app.use((req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress || 'unknown';
    const isAuthRoute = req.path.startsWith('/v1/auth');
    const maxRequests = isAuthRoute ? AUTH_RATE_LIMIT_MAX : RATE_LIMIT_MAX;
    const key = `${ip}:${isAuthRoute ? 'auth' : 'general'}`;
    const now = Date.now();

    const record = rateLimitStore.get(key);
    if (!record || now > record.resetTime) {
      rateLimitStore.set(key, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    } else {
      record.count += 1;
      if (record.count > maxRequests) {
        res.setHeader('Retry-After', Math.ceil((record.resetTime - now) / 1000));

        return res.status(429).json({ message: 'Too many requests, please try again later' });
      }
    }
    next();
  });

  // Security headers middleware
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'prod') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Only expose Swagger in non-production environments
  if (process.env.NODE_ENV !== 'prod') {
    const options = new DocumentBuilder()
      .setTitle('Impler API')
      .setDescription('The Impler API description')
      .setVersion('1.0')
      .addApiKey(
        {
          type: 'apiKey',
          name: ACCESS_KEY_NAME,
          in: 'header',
        },
        ACCESS_KEY_NAME
      )
      .addTag('Project')
      .build();
    const document = SwaggerModule.createDocument(app, options);

    SwaggerModule.setup('api', app, document);
  }

  if (process.env.SENTRY_DSN) {
    Sentry.init({
      tracesSampleRate: 1.0,
      dsn: process.env.SENTRY_DSN,
      integrations: [new Sentry.Integrations.Console({ tracing: true })],
    });
  }

  // Always register exception filter (with or without Sentry)
  const { httpAdapter } = app.get(HttpAdapterHost);
  app.useGlobalFilters(new SentryFilter(httpAdapter));

  if (expressApp) {
    await app.init();
  } else {
    await app.listen(process.env.PORT);
  }

  // Graceful shutdown
  app.enableShutdownHooks();

  Logger.log(`Started application in NODE_ENV=${process.env.NODE_ENV} on port ${process.env.PORT}`);

  return app;
}

const corsOptionsDelegate = function (req, callback) {
  const allowedOrigins = [process.env.WIDGET_BASE_URL, process.env.WEB_BASE_URL].filter(Boolean);
  const corsOptions = {
    credentials: true,
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    maxAge: 86400, // Cache preflight responses for 24 hours
    preflightContinue: false,
    allowedHeaders: ['Content-Type', 'x-openreplay-session-token', ACCESS_KEY_NAME, 'sentry-trace', 'baggage'],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  };

  callback(null, corsOptions);
};
