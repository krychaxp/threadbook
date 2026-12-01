// Keep this allowlist in sync with the push_subscriptions endpoint constraint.
const allowedEndpoint =
  /^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)\/[^\s\\#]*$/;

export function isSupportedPushEndpoint(endpoint: string): boolean {
  return allowedEndpoint.test(endpoint) && URL.canParse(endpoint);
}
