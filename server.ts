import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import directPayHandler from './api/saspay/direct-pay.js';
import confirmOtpHandler from './api/saspay/confirm-otp.js';
import verifyHandler from './api/saspay/verify.js';
import webhookHandler from './api/saspay/webhook.js';
import referralCommissionsHandler from './api/referrals/commissions.js';
import withdrawalRequestHandler from './api/withdrawals/request.js';
import sonaraPayCreateHandler from './api/sonarapay/create.js';
import sonaraPayVerifyHandler from './api/sonarapay/verify.js';
import sonaraPayWebhookHandler from './api/sonarapay/webhook.js';
import unifiedWebhookHandler from './api/webhook.js';
import checkDepositHandler from './api/check-deposit.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Route webhook unifiée (SASPay & SonaraPay) : répond TOUJOURS 200 OK
  app.all(
    '/api/webhook',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req: Request, res: Response) => {
      Promise.resolve(unifiedWebhookHandler(req, res)).catch((err) => {
        console.error('[WEBHOOK-EXPRESS]', err);
        if (!res.headersSent) {
          res.status(200).json({ received: true });
        }
      });
    }
  );

  // Le webhook SasPay doit recevoir le Buffer brut avant express.json()
  app.all(
    '/api/saspay/webhook',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req: Request, res: Response) => {
      Promise.resolve(webhookHandler(req, res)).catch((err) => {
        console.error('[SASPAY-WEBHOOK-EXPRESS]', err);
        if (!res.headersSent) {
          res.status(200).json({ received: true });
        }
      });
    }
  );

  // Le webhook SonaraPay doit TOUJOURS répondre 200 OK, même si le corps est mal formé
  app.all(
    '/api/sonarapay/webhook',
    express.raw({ type: '*/*', limit: '1mb' }),
    (req: Request, res: Response) => {
      Promise.resolve(sonaraPayWebhookHandler(req, res)).catch((err) => {
        console.error('[SONARAPAY-WEBHOOK-EXPRESS]', err);
        if (!res.headersSent) {
          res.status(200).json({ received: true });
        }
      });
    }
  );

  app.use(express.json({ limit: '1mb' }));

  app.post(
    '/api/saspay/direct-pay',
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(directPayHandler(req, res)).catch(next);
    }
  );

  app.post(
    '/api/saspay/confirm-otp',
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(confirmOtpHandler(req, res)).catch(next);
    }
  );

  app.all('/api/saspay/verify', (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(verifyHandler(req, res)).catch(next);
  });

  app.all('/api/withdrawals/request', (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(withdrawalRequestHandler(req, res)).catch(next);
  });

  app.post(
    '/api/referrals/commissions',
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(referralCommissionsHandler(req, res)).catch(next);
    }
  );

  app.post(
    '/api/sonarapay/create',
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(sonaraPayCreateHandler(req, res)).catch(next);
    }
  );

  app.all('/api/sonarapay/verify', (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(sonaraPayVerifyHandler(req, res)).catch(next);
  });

  app.all('/api/check-deposit', (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(checkDepositHandler(req, res)).catch(next);
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Erreur interne du serveur.';
    res.status(500).json({ error: message });
  });

  return app;
}

async function startServer() {
  const app = createApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pi Invest Africa server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
