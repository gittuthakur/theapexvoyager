import type { WhatsAppCloudConfig } from '@/lib/whatsappCloud/config';

export async function sendWhatsAppText(
  config: WhatsAppCloudConfig,
  to: string,
  body: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!config.accessToken || !config.phoneNumberId) throw new Error('WHATSAPP_NOT_CONFIGURED');
  if (!/^\d{7,15}$/.test(to)) throw new Error('WHATSAPP_RECIPIENT_INVALID');
  const text = body.trim().slice(0, 4096);
  if (!text) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetchImpl('https://graph.facebook.com/' + config.graphVersion + '/' + config.phoneNumberId + '/messages', {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Authorization: 'Bearer ' + config.accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body: text }
      })
    });
    if (!response.ok) {
      console.error('[whatsapp-cloud] outbound failed', { status: response.status });
      throw new Error('WHATSAPP_SEND_FAILED');
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'WHATSAPP_SEND_FAILED') throw error;
    console.error('[whatsapp-cloud] outbound failed', { reason: controller.signal.aborted ? 'timeout' : 'network' });
    throw new Error('WHATSAPP_SEND_FAILED');
  } finally {
    clearTimeout(timer);
  }
}
