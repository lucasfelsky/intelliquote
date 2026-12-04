import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import path from 'path';
import { authEnv } from './config/env';
import {
  ATTACHMENT_JSON_BODY_LIMIT_BYTES,
  ATTACHMENT_TOO_LARGE_MESSAGE,
} from './constants/attachments';
import {
  CR_ATTACHMENT_JSON_BODY_LIMIT_BYTES,
  CR_ATTACHMENT_TOO_LARGE_MESSAGE,
} from './constants/commercialRequestAttachments';
import { FORECAST_JSON_BODY_LIMIT_BYTES, FORECAST_TOO_LARGE_MESSAGE } from './constants/forecast';
import {
  INDENT_PORTAL_BAD_REQUEST_MESSAGE,
  INDENT_PORTAL_BODY_TOO_LARGE_MESSAGE,
  INDENT_SEND_JSON_BODY_LIMIT_BYTES,
  INDENT_SEND_TOO_LARGE_MESSAGE,
} from './constants/indentPortal';
import { PO_JSON_BODY_LIMIT_BYTES } from './constants/purchaseOrder';
import {
  SUPPLIER_DOCUMENT_JSON_BODY_LIMIT_BYTES,
  SUPPLIER_DOCUMENT_TOO_LARGE_MESSAGE,
} from './constants/supplierDocuments';
import { router } from './routes';
import { HealthService } from './services/HealthService';
import { portalRoutes } from './routes/PortalRoutes';
import { creditPortalRoutes } from './routes/CreditPortalRoutes';
import { indentPortalRoutes } from './routes/IndentPortalRoutes';
import { exchangeRateRoutes } from './routes/ExchangeRateRoutes';
import { internalJobRoutes } from './routes/InternalJobRoutes';
import { requireAuthBeforeBody } from './middlewares/auth';
import { traceIdMiddleware } from './middlewares/traceId';

const app = express();
const publicPath = process.env.NODE_ENV === 'production'
  ? path.join(process.cwd(), 'dist', 'public')
  : path.join(process.cwd(), 'public');
const allowedOrigins = new Set(authEnv.corsOrigins);

app.set('trust proxy', 1);

// traceId vem antes de tudo: erros de parse de JSON, CORS e auth também
// ganham um id de correlação no log.
app.use(traceIdMiddleware);

app.use(
  helmet({
    contentSecurityPolicy: false,
  }),
);
app.use(
  cors({
    credentials: true,
    origin: (origin, callback) => {
      // Sem Origin = request server-to-server (curl, Firebase Hosting rewrite,
      // Cloud Run proxy, etc). Permitimos para nao bloquear o rewrite.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin nao permitida pelo CORS.'));
    },
  }),
);
// Handler para preflight/POST que cai no throw acima (origin nao permitida).
// Sem isso o Express devolve HTML 500, e a SPA quebra com "Unexpected token '<'".
app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.message?.includes('Origin nao permitida')) {
    res.status(403).json({ message: 'Origem não autorizada.' });
    return;
  }
  next(err);
});

// A autenticacao antecipada precisa dos cookies (nao le o corpo).
app.use(cookieParser());

// Jobs internos (Cloud Scheduler, OIDC): antes de qualquer parser global e das
// rotas autenticadas; a rota tem parser proprio (16kb) e nao usa auth de usuario.
app.use(internalJobRoutes);

// Nos prefixos com parser grande, sem login responde 401 antes de bufferizar/parsear
// o corpo; o corpo e drenado para o cliente receber o 401 (nao ECONNRESET), como o
// body-parser faz no 413. O requireAuth das rotas continua valendo.
// Aumentar o limite apenas para as rotas de importação (onde enviamos a planilha base64)
app.use('/api/v1/catalog-items/import', requireAuthBeforeBody, express.json({ limit: '10mb' }));
app.use('/api/v1/suppliers/import', requireAuthBeforeBody, express.json({ limit: '10mb' }));

// Idem para /quote-responses: o botão "Enviar Ordem de Compra" envia um PDF
// em base64 no corpo (POST /:id/purchase-order). Sem este override, o
// parser global de 1mb abaixo rejeita (413) qualquer PDF acima de ~740KB
// ANTES de chegar ao controller. O corpo do reply (mesmo prefixo) é minúsculo,
// sem efeito colateral prático em aumentar o limite aqui também.
// Rota interna autenticada (o portal do fornecedor usa /api/portal/:token, nao este prefixo).
// A PO aceita ate 5 PDFs somando 10 MB; em base64 isso pede ~14 MiB de corpo (PO_JSON_BODY_LIMIT_BYTES).
app.use('/api/v1/quote-responses', requireAuthBeforeBody, express.json({ limit: PO_JSON_BODY_LIMIT_BYTES }));

// Idem para a Ordem de Compra ao PARCEIRO de Credit Support (PR4b): mesmo PDF em base64 no corpo.
// So' este path ganha o parser grande (PO_JSON_BODY_LIMIT_BYTES: ate 5 PDFs, 10 MB no total);
// revoke/resend do mesmo prefixo continuam no parser global de 1mb.
app.use(
  '/api/v1/credit-support-requests/:id/purchase-order',
  requireAuthBeforeBody,
  express.json({ limit: PO_JSON_BODY_LIMIT_BYTES }),
);

// PO direta do Forecast (item de preco fechado): mesmos PDFs em base64 (ate 5, 10 MB no total) no corpo. So' este path ganha o
// parser grande; o resto de /forecast segue no global de 1mb. Sem login responde 401 antes de ler o corpo.
app.use(
  '/api/v1/forecast/snapshots/:id/po-preco-fechado',
  requireAuthBeforeBody,
  express.json({ limit: PO_JSON_BODY_LIMIT_BYTES }),
);

// /attachments recebe o arquivo em base64 no JSON (limite de negocio: 5MB).
// Com o parser global de 1mb, qualquer anexo acima de ~740KB seria rejeitado
// com 413 em HTML antes de chegar ao controller. Limite derivado do maximo de
// negocio + overhead do base64; o 413 vira JSON com mensagem amigavel.
app.use(
  '/api/v1/attachments',
  requireAuthBeforeBody,
  express.json({ limit: ATTACHMENT_JSON_BODY_LIMIT_BYTES }),
);
app.use(
  '/api/v1/attachments',
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ message: ATTACHMENT_TOO_LARGE_MESSAGE });
      return;
    }
    next(err);
  },
);

// /supplier-documents recebe o arquivo (PDF/PNG/JPEG ate 10MB) em base64 no JSON. Mesmo
// padrao de /attachments: parser maior so neste prefixo e 413 em JSON com mensagem amigavel.
app.use(
  '/api/v1/supplier-documents',
  requireAuthBeforeBody,
  express.json({ limit: SUPPLIER_DOCUMENT_JSON_BODY_LIMIT_BYTES }),
);
app.use(
  '/api/v1/supplier-documents',
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ message: SUPPLIER_DOCUMENT_TOO_LARGE_MESSAGE });
      return;
    }
    next(err);
  },
);

// Anexos tecnicos da solicitacao do comercial (PDF/PNG/JPEG ate 10MB em base64 no JSON). Parser
// maior so neste prefixo (login antes de ler o corpo) e 413 em JSON com mensagem amigavel.
app.use(
  '/api/v1/commercial-requests/:id/attachments',
  requireAuthBeforeBody,
  express.json({ limit: CR_ATTACHMENT_JSON_BODY_LIMIT_BYTES }),
);
app.use(
  '/api/v1/commercial-requests/:id/attachments',
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ message: CR_ATTACHMENT_TOO_LARGE_MESSAGE });
      return;
    }
    next(err);
  },
);

// /forecast/import recebe a planilha de Forecast (.xlsx) em base64 no JSON (corpo de ate 10MB).
// Mesmo padrao de /attachments: parser maior so neste prefixo e 413 em JSON com mensagem amigavel.
app.use(
  '/api/v1/forecast/import',
  requireAuthBeforeBody,
  express.json({ limit: FORECAST_JSON_BODY_LIMIT_BYTES }),
);
app.use(
  '/api/v1/forecast/import',
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ message: FORECAST_TOO_LARGE_MESSAGE });
      return;
    }
    next(err);
  },
);

// IQ Indent PR 4: o envio ao fornecedor leva ate 3 PDFs (10MB somados) em base64 no JSON. Mesmo padrao: parser maior so neste
// caminho, depois da autenticacao (sem login o corpo nem e lido), e 413 em JSON com mensagem amigavel.
app.use(
  '/api/v1/indent/quotes/:id/send',
  requireAuthBeforeBody,
  express.json({ limit: INDENT_SEND_JSON_BODY_LIMIT_BYTES }),
);
app.use(
  '/api/v1/indent/quotes/:id/send',
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ message: INDENT_SEND_TOO_LARGE_MESSAGE });
      return;
    }
    next(err);
  },
);

// Portal PUBLICO do fornecedor do Indent: JSON malformado ou corpo > 1 MB tambem respondem JSON em ingles e `no-store` (sem eco do corpo).
// Parser proprio so neste prefixo, com o mesmo limite do global; as demais rotas nao mudam.
app.use(
  '/api/indent-portal',
  (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  },
  express.json({ limit: '1mb' }),
  (err: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.setHeader('Connection', 'close');
      res.status(413).json({ message: INDENT_PORTAL_BODY_TOO_LARGE_MESSAGE, code: 'BODY_TOO_LARGE' });
      return;
    }
    if (typeof err?.type === 'string' && err.type.startsWith('entity.')) {
      res.setHeader('Connection', 'close');
      res.status(400).json({ message: INDENT_PORTAL_BAD_REQUEST_MESSAGE, code: 'BAD_REQUEST' });
      return;
    }
    next(err);
  },
);

// Limite global de payload para os demais endpoints (proteção genérica)
app.use(express.json({ limit: '1mb' }));
app.use(portalRoutes);
app.use(creditPortalRoutes);
app.use(indentPortalRoutes);
app.use(exchangeRateRoutes);
app.use(router);
app.use(express.static(publicPath));

app.get('/health/live', (_req, res) => {
  res.status(200).json(HealthService.getLiveness());
});

app.get('/health/ready', async (_req, res) => {
  const payload = await HealthService.getReadiness();
  res.status(payload.status === 'ok' ? 200 : 503).json(payload);
});

app.get('/health', async (_req, res) => {
  const payload = await HealthService.getReadiness();
  res.status(payload.status === 'ok' ? 200 : 503).json({
    ...payload,
    buildTag: process.env.BACKEND_BUILD_TAG ?? 'dev',
  });
});

// Serve o bundle SPA React como fallback se o Firebase Hosting cair
// e o usuario acessar o Cloud Run direto. O React app e copiado
// para dist/public/web/ pelo Dockerfile (quando SPA estiver embarcada
// no container); hoje em producao, o index.html servindo e o do Firebase Hosting.
//
// A raiz "/" passa a responder 404 explicito: o frontend React vive
// no Firebase Hosting (intelliquote.portal-comex.com) e nao no Cloud Run.
// Isso substitui o legado `public/index.html` removido na Fase 8.
app.get('/', (_req, res) => {
  res.status(404).json({
    message:
      'API IntelliQuote. O frontend React vive no Firebase Hosting; este endpoint serve apenas /api/** e /portal.',
  });
});

// Portal publico do fornecedor: suppliers recebem links magicos
// (ex: intelliquote-api-...run.app/portal?token=...) e esta pagina
// consome `/api/portal/:token`. A pagina em si continua sendo HTML
// estatico (sem dependencia do bundle React) ate migrarmos.
app.get('/portal', (_req, res) => {
  // Forca revalidacao (ETag/304 continuam validos) para o fornecedor nao ficar
  // preso a uma versao antiga do portal.html em cache.
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicPath, 'portal.html'));
});

// Portal publico do parceiro de credito (link do e-mail: /portal/credit?token=...).
app.get('/portal/credit', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(publicPath, 'credit-portal.html'));
});

// Pagina publica do portal do fornecedor do IQ Indent (link do e-mail: /portal/indent?token=...). CSP so nestas 3 rotas (o helmet global
// segue com contentSecurityPolicy: false). A API publica e chamada no Cloud Run direto quando a pagina vem do Hosting (mesmo padrao de
// portal.html/credit-portal.html), por isso a origem do Cloud Run entra no connect-src.
export const INDENT_PORTAL_API_ORIGIN = 'https://intelliquote-api-705697815580.southamerica-east1.run.app';
export const INDENT_PORTAL_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data:",
  `connect-src 'self' ${INDENT_PORTAL_API_ORIGIN}`,
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

function sendIndentPortalFile(res: express.Response, file: string): void {
  res.setHeader('Content-Security-Policy', INDENT_PORTAL_CSP);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(publicPath, file));
}

app.get('/portal/indent', (_req, res) => sendIndentPortalFile(res, 'indent-portal.html'));
app.get('/portal/indent/app.css', (_req, res) => sendIndentPortalFile(res, 'indent-portal.css'));
app.get('/portal/indent/app.js', (_req, res) => sendIndentPortalFile(res, 'indent-portal.js'));

export { app };
