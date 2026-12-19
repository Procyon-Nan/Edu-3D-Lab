import 'reflect-metadata'
import { Controller, Get, Inject, Req, Res } from '@nestjs/common'
import type { Server } from '@edu/server'
import type { Request, Response } from 'express'
import { API_BACKEND } from '../tokens'
import { ensureRequestMeta } from '../transport/http'

@Controller('api')
export class HealthController {
  constructor(@Inject(API_BACKEND) private readonly backend: Server) {}

  @Get('health')
  async health(@Req() req: Request, @Res() res: Response): Promise<void> {
    const { requestId } = ensureRequestMeta(req)
    res.setHeader('X-Request-Id', requestId)
    try {
      await this.backend.ready()
      res.status(200).json({ status: 'ok' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[api] requestId=${requestId} readiness check failed: ${message}`)
      res.status(503).json({
        code: 'NOT_READY',
        message: '服务尚未就绪',
        requestId,
      })
    }
  }
}
