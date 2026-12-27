import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AccountDeletionService } from '@/account/account-deletion.service.js';
import { CurrentUser } from '@/auth/current-user.decorator.js';
import { sendCookies } from '@/auth/send-cookies.js';
import { DocumentsSession } from '@/auth/session-docs.decorator.js';
import { ContractResponse } from '@/common/contract-response.js';
import { RateLimit } from '@/common/rate-limits.js';
import { ZodValidationPipe } from '@/common/zod-validation.pipe.js';
import {
  type DeleteAccountRequest,
  deleteAccountRequestSchema,
  type User,
} from '@/contract/auth.js';
import { componentRef } from '@/contract/openapi.js';

// Guarded, so kept off the @Public() AuthController
@ApiTags('auth')
@Controller('auth')
export class AccountController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post('delete-account')
  @RateLimit('deleteAccount')
  @DocumentsSession()
  @ApiBody({ schema: { $ref: componentRef('DeleteAccountRequest') } })
  @ContractResponse(z.null())
  async deleteAccount(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(deleteAccountRequestSchema))
    body: DeleteAccountRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const headers = fromNodeHeaders(req.headers);
    return sendCookies(res, await this.deletion.delete(user, body, headers));
  }
}
