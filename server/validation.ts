import type { NextFunction, Request, Response } from 'express';
import { z, type ZodSchema } from 'zod';
import { sendProblem } from './auth';

/**
 * Express middleware factory that validates req.body with a Zod schema
 * and returns a standardized RFC 7807 422 response with field-level errors.
 */
export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const errors = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));
      sendProblem(
        res,
        422,
        'Erro de validação',
        errors[0]?.message || 'Dados inválidos na requisição.',
        errors,
      );
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export const loginSchema = z
  .object({
    email: z.string().trim().min(1, 'O campo e-mail é obrigatório.').email('Informe um e-mail válido.'),
    password: z.string().optional(),
    skip_2fa: z.boolean().optional(),
    totp_code: z.string().optional(),
  })
  .passthrough();

export const verify2faSchema = z
  .object({
    pre_session_token: z.string().optional(),
    pre_auth_token: z.string().optional(),
    challenge_token: z.string().optional(),
    code: z.string().optional(),
    totp_code: z.string().optional(),
  })
  .passthrough();

export const bulkRequestsSchema = z
  .object({
    request_ids: z
      .array(z.string().trim().min(1))
      .min(1, 'Selecione ao menos uma solicitação para executar a ação em massa.')
      .max(100, 'Informe entre 1 e 100 solicitações por ação em massa.'),
    status: z
      .enum(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'])
      .optional(),
    priority: z.enum(['LOW', 'NORMAL', 'HIGH']).optional(),
    assignee_id: z.string().nullable().optional(),
  })
  .passthrough();

export const patchRequestSchema = z
  .object({
    status: z
      .enum(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'])
      .optional(),
    priority: z.enum(['LOW', 'NORMAL', 'HIGH']).optional(),
    assignee_id: z.string().nullable().optional(),
  })
  .passthrough();

export const createClientNoteSchema = z.object({
  content: z.string().trim().min(1, 'O conteúdo da nota é obrigatório.').max(4000, 'Nota muito longa (máx. 4000 caracteres).'),
  category: z.enum(['geral', 'fiscal', 'financeiro', 'risco', 'alinhamento']).optional(),
  pinned: z.boolean().optional(),
});

export const createTenantSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, 'Slug deve conter 3 a 48 caracteres alfanuméricos minúsculos e hífens.'),
  name: z.string().trim().min(2, 'Nome do escritório é obrigatório.').max(120),
  plan: z.enum(['starter', 'standard', 'enterprise']).optional(),
});

export const initialSetupSchema = z.object({
  office_name: z.string().trim().min(2, 'Informe o nome do escritório.').max(120),
  office_email: z.string().trim().email('Informe um e-mail institucional válido.').optional().or(z.literal('')),
  admin_name: z.string().trim().min(2, 'Informe o nome do administrador.').max(120),
  admin_email: z.string().trim().email('Informe um e-mail válido para o administrador.'),
  password: z
    .string()
    .min(8, 'A senha do administrador deve conter no mínimo 8 caracteres.')
    .max(128, 'A senha deve conter no máximo 128 caracteres.'),
});
