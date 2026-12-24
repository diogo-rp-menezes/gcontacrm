import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { sendProblem } from './auth';
import { newId } from './db';
import { storageProvider } from './storage';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.msi',
  '.bat',
  '.cmd',
  '.com',
  '.scr',
  '.ps1',
  '.sh',
  '.bash',
  '.zsh',
  '.vbs',
  '.vbe',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.php',
  '.phtml',
  '.asp',
  '.aspx',
  '.jsp',
  '.jar',
  '.dll',
  '.so',
  '.dylib',
  '.reg',
  '.lnk',
  '.hta',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.rtf',
  '.csv',
  '.txt',
  '.xml',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.zip',
  '.rar',
  '.7z',
  '.ofx',
  '.ret',
  '.rem',
  '.sped',
  '.pfx',
  '.p12',
]);

const BLOCKED_MIME_PREFIXES = [
  'text/html',
  'application/xhtml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-msdownload',
  'application/x-dosexec',
  'application/x-sh',
  'application/x-httpd-php',
];

export class UploadValidationError extends Error {
  status: number;
  title: string;

  constructor(message: string, status = 422, title = 'Arquivo não permitido') {
    super(message);
    this.name = 'UploadValidationError';
    this.status = status;
    this.title = title;
  }
}

export function validateUploadFile(originalname: string, mimetype: string): {
  valid: boolean;
  reason?: string;
} {
  const cleanName = path.basename(String(originalname || '')).trim();
  const ext = path.extname(cleanName).toLowerCase();
  const mime = String(mimetype || '').toLowerCase().trim();

  if (!cleanName) {
    return { valid: false, reason: 'Nome de arquivo inválido.' };
  }

  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      reason: `Extensão de arquivo "${ext}" bloqueada por política de segurança.`,
    };
  }

  if (BLOCKED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
    return {
      valid: false,
      reason: `Tipo de conteúdo "${mime}" bloqueado por política de segurança.`,
    };
  }

  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      reason: `Extensão "${ext}" não suportada. Envie PDF, planilhas, documentos Office, XML, CSV, TXT, imagens ou arquivos compactados.`,
    };
  }

  return { valid: true };
}

const safeMulter = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const check = validateUploadFile(file.originalname, file.mimetype);
    if (!check.valid) {
      cb(new UploadValidationError(check.reason || 'Arquivo não permitido.'));
      return;
    }
    cb(null, true);
  },
});

export function singleSafeUpload(fieldName = 'file') {
  const handler = safeMulter.single(fieldName);
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof UploadValidationError) {
          sendProblem(res, err.status, err.title, err.message);
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            sendProblem(
              res,
              413,
              'Arquivo muito grande',
              'O tamanho máximo permitido por arquivo é de 25 MB.',
            );
            return;
          }
          sendProblem(res, 422, 'Erro no upload', err.message);
          return;
        }
        sendProblem(
          res,
          422,
          'Falha ao processar arquivo',
          err instanceof Error ? err.message : 'Arquivo inválido.',
        );
        return;
      }

      if (!req.file) {
        next();
        return;
      }

      const ext = path.extname(req.file.originalname || '').toLowerCase().slice(0, 12);
      const safeExt = /^[.a-z0-9]+$/.test(ext) ? ext : '';
      const storageKey = `${newId()}${safeExt}`;
      const buffer = req.file.buffer || Buffer.alloc(0);

      storageProvider
        .putBuffer(storageKey, buffer, req.file.mimetype || 'application/octet-stream')
        .then(() => {
          if (req.file) {
            req.file.filename = storageKey;
            req.file.path = storageProvider.resolveLocalPath?.(storageKey) || storageKey;
          }
          next();
        })
        .catch((storeErr: unknown) => {
          sendProblem(
            res,
            500,
            'Falha ao armazenar arquivo',
            storeErr instanceof Error ? storeErr.message : 'Erro interno de armazenamento.',
          );
        });
    });
  };
}

const safeMultiMulter = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 30,
  },
  fileFilter: (_req, file, cb) => {
    const check = validateUploadFile(file.originalname, file.mimetype);
    if (!check.valid) {
      cb(new UploadValidationError(check.reason || 'Arquivo não permitido.'));
      return;
    }
    cb(null, true);
  },
});

export function multiSafeUpload(fieldName = 'files', maxCount = 30) {
  const handler = safeMultiMulter.array(fieldName, maxCount);
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof UploadValidationError) {
          sendProblem(res, err.status, err.title, err.message);
          return;
        }
        if (err instanceof multer.MulterError) {
          sendProblem(res, 422, 'Erro no upload em lote', err.message);
          return;
        }
        sendProblem(
          res,
          422,
          'Falha ao processar lote de arquivos',
          err instanceof Error ? err.message : 'Arquivo inválido.',
        );
        return;
      }

      const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
      if (files.length === 0) {
        next();
        return;
      }

      Promise.all(
        files.map(async (f) => {
          const ext = path.extname(f.originalname || '').toLowerCase().slice(0, 12);
          const safeExt = /^[.a-z0-9]+$/.test(ext) ? ext : '';
          const storageKey = `${newId()}${safeExt}`;
          await storageProvider.putBuffer(
            storageKey,
            f.buffer || Buffer.alloc(0),
            f.mimetype || 'application/octet-stream',
          );
          f.filename = storageKey;
          f.path = storageProvider.resolveLocalPath?.(storageKey) || storageKey;
        }),
      )
        .then(() => next())
        .catch((storeErr: unknown) => {
          sendProblem(
            res,
            500,
            'Falha ao armazenar lote de arquivos',
            storeErr instanceof Error ? storeErr.message : 'Erro interno de armazenamento.',
          );
        });
    });
  };
}
