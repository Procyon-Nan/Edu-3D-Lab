import 'reflect-metadata'
/// <reference types="multer" />
import { All, Controller, Inject, Req, Res, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import type { ApiHandlers } from '@edu/server'
import type { Request, Response } from 'express'
import { API_HANDLERS } from '../tokens'
import { handleApiRequest } from '../transport/http'

@Controller('api')
export class ApiController {
  constructor(@Inject(API_HANDLERS) private readonly handlers: ApiHandlers) {}

  @All('*path')
  @UseInterceptors(FileInterceptor('file'))
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    await handleApiRequest(this.handlers, req, res)
  }
}
