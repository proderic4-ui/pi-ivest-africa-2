import { handleUnifiedWebhook } from '../_webhookCore.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  await handleUnifiedWebhook(req, res, 'sonarapay');
}
