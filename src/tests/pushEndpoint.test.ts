import { describe, expect, it, vi } from 'vitest';
import { sendNotification } from 'web-push';
import { isSupportedPushEndpoint } from '@/lib/pushEndpoint';
import { sendWebPushNotification } from '@/lib/webPushServer';

vi.mock('web-push', () => ({ sendNotification: vi.fn() }));

describe('Web Push endpoints', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/test',
    'https://updates.push.services.mozilla.com/wpush/v2/test',
    'https://web.push.apple.com/test',
    'https://wns2-bl2p.notify.windows.com/?token=test',
  ])('accepts %s', (endpoint) => {
    expect(isSupportedPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    'https://example.test/push',
    'http://fcm.googleapis.com/fcm/send/test',
    'https://fcm.googleapis.com.example.test/push',
    'https://fcm.googleapis.com:8443/push',
    'https://user@fcm.googleapis.com/push',
  ])('rejects %s', (endpoint) => {
    expect(isSupportedPushEndpoint(endpoint)).toBe(false);
  });

  it('checks stored addresses before calling the Web Push transport', async () => {
    const payload = {
      title: 'ThreadBook',
      body: 'Przypomnienie',
      url: '/',
      tag: 'reading-reminder',
    };
    const vapid = {
      publicKey: 'public-key',
      privateKey: 'private-key',
      subject: 'https://threadbook.example',
    };
    const keys = { p256dh: 'public-key', auth: 'auth-key' };
    const rejected = await sendWebPushNotification(
      { endpoint: 'https://example.test/push', ...keys },
      payload,
      vapid
    );
    expect(rejected.status).toBe('failed');
    expect(sendNotification).not.toHaveBeenCalled();

    const delivered = await sendWebPushNotification(
      { endpoint: 'https://web.push.apple.com/test', ...keys },
      payload,
      vapid
    );
    expect(delivered.status).toBe('sent');
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });
});
