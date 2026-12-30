const PUBLIC_ESTIMATE_PATH = /^\/estimate\/([^/]+)\/?$/;
const IN_APP_ESTIMATES_PATH = /^\/estimates(?:\/([^/]*))?\/?$/;

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function decodePathSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function publicEstimatePath(shareToken: string): string {
  return `/estimate/${encodeURIComponent(shareToken)}`;
}

export function inAppEstimateListPath(): string {
  return '/estimates';
}

export function inAppEstimatePath(estimateId: string): string {
  const id = estimateId.trim();
  return id ? `/estimates/${encodeURIComponent(id)}` : inAppEstimateListPath();
}

export function publicEstimateUrl(baseUrl: string, shareToken: string): string {
  return `${trimBaseUrl(baseUrl)}${publicEstimatePath(shareToken)}`;
}

export function inAppEstimateUrl(baseUrl: string, estimateId: string): string {
  return `${trimBaseUrl(baseUrl)}${inAppEstimatePath(estimateId)}`;
}

export function readPublicEstimateToken(pathname: string): string {
  const match = pathname.match(PUBLIC_ESTIMATE_PATH);
  return match ? decodePathSegment(match[1]) : '';
}

export function isInAppEstimatesPath(pathname: string): boolean {
  return IN_APP_ESTIMATES_PATH.test(pathname);
}

export function readInAppEstimateId(pathname: string): string {
  const match = pathname.match(IN_APP_ESTIMATES_PATH);
  const raw = match?.[1] || '';
  return raw ? decodePathSegment(raw) : '';
}
