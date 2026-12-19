import 'reflect-metadata'
import {
  Catch,
  Module,
  type ArgumentsHost,
  type DynamicModule,
  type ExceptionFilter,
  type INestApplication,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ExpressAdapter } from '@nestjs/platform-express'
import type { Server } from '@edu/server'
import express from 'express'
import type { Request, Response } from 'express'
import { ApiController } from './controllers/api.controller'
import { HealthController } from './controllers/health.controller'
import { API_BACKEND, API_HANDLERS } from './tokens'
import { sendFailure } from './transport/errors'
import {
  ensureRequestMeta,
  jsonParserErrorMiddleware,
  requestMetadataMiddleware,
} from './transport/http'

const JSON_BODY_LIMIT = '10mb'

@Catch()
class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp()
    const req = http.getRequest<Request>()
    const res = http.getResponse<Response>()
    const { requestId } = ensureRequestMeta(req)
    sendFailure(res, requestId, exception)
  }
}

@Module({})
class ApiModule {
  static register(backend: Server): DynamicModule {
    return {
      module: ApiModule,
      controllers: [HealthController, ApiController],
      providers: [
        { provide: API_BACKEND, useValue: backend },
        { provide: API_HANDLERS, useValue: backend.handlers },
      ],
    }
  }
}

export async function createApiApp(backend: Server): Promise<INestApplication> {
  const expressApp = express()
  expressApp.disable('x-powered-by')
  expressApp.use(requestMetadataMiddleware)
  expressApp.use(express.json({ limit: JSON_BODY_LIMIT }))
  expressApp.use(jsonParserErrorMiddleware)
  const adapter = new ExpressAdapter(expressApp)
  const app = await NestFactory.create(ApiModule.register(backend), adapter, {
    bodyParser: false,
    logger: false,
  })
  app.useGlobalFilters(new ApiExceptionFilter())
  await app.init()
  return app
}
