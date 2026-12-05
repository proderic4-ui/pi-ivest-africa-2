import { handleUnifiedWebhook } from './_webhookCore.js';

export default async function handler(req, res) {
  return handleUnifiedWebhook(req, res);
}
