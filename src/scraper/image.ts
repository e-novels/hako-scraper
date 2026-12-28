import { getNetwork, network } from '../utilities'
import { BASE_URL, doclnClient } from './client'

const IMAGE_ACCEPT_HEADERS: Record<string, string> = {
  Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
}

function isAssetUrl(value: unknown): boolean {
  return typeof value === 'string' && (value.startsWith('novel-ext:') || value.startsWith('novel-media:'))
}

function isDataUrl(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('data:')
}

function isHostFetchAssetUrlAvailable(): boolean {
  try {
    return typeof getNetwork().fetchAssetUrl === 'function'
  } catch {
    return false
  }
}

function isUnsupportedAssetUrlError(err: unknown): boolean {
  const message = String((err as { message?: unknown })?.message ?? err ?? '').toLowerCase()
  return (
    message.includes('not a function') ||
    message.includes('not implemented') ||
    message.includes('unsupported channel') ||
    message.includes('unknown channel') ||
    message.includes('no handler registered')
  )
}

export function toArchiveImageUrl(url: string): string {
  if (!url) return ''
  const trimmed = url.trim()
  if (
    !trimmed ||
    isDataUrl(trimmed) ||
    isAssetUrl(trimmed) ||
    /^https?:\/\/web\.archive\.org\//i.test(trimmed)
  ) {
    return trimmed
  }
  return `https://web.archive.org/web/20210609011352im_/${trimmed}`
}

export function normalizeImageUrl(imageUrl: string, baseUrl = BASE_URL): string {
  const normalizedUrl = (imageUrl || '').trim()
  if (!normalizedUrl) return ''
  if (isDataUrl(normalizedUrl) || isAssetUrl(normalizedUrl)) {
    return normalizedUrl
  }
  if (normalizedUrl.startsWith('//')) {
    return normalizeImageUrl(`https:${normalizedUrl}`, baseUrl)
  }
  if (
    /^https?:\/\/[^/]*\.?bp\.blogspot\.com\//i.test(normalizedUrl) ||
    /^https?:\/\/lh\d+\.googleusercontent\.com\//i.test(normalizedUrl) ||
    /^https?:\/\/blogger\.googleusercontent\.com\//i.test(normalizedUrl)
  ) {
    return toArchiveImageUrl(normalizedUrl)
  }
  if (/^i\d*\.(hako\.vip|docln\.net|docln\.sbs)\//i.test(normalizedUrl)) {
    return `https://${normalizedUrl}`
  }
  if (!/^https?:\/\//i.test(normalizedUrl)) {
    try {
      return new URL(normalizedUrl, baseUrl).toString()
    } catch {
      return `${baseUrl.replace(/\/+$/, '')}/${normalizedUrl.replace(/^\/+/, '')}`
    }
  }
  return normalizedUrl
}

export function resolveUrl(urlStr: string, baseUrl = BASE_URL): string {
  if (!urlStr) return ''
  const trimmed = urlStr.trim()
  if (!trimmed) return ''
  return normalizeImageUrl(trimmed, baseUrl)
}

export function toProxyImageUrl(url: string, baseUrl = BASE_URL): string {
  if (!url) return ''
  const trimmed = url.trim()
  if (
    !trimmed ||
    isDataUrl(trimmed) ||
    isAssetUrl(trimmed) ||
    /^https?:\/\/(?:images\.weserv\.nl|web\.archive\.org)\//i.test(trimmed)
  ) {
    return trimmed
  }
  try {
    const normalized = normalizeImageUrl(trimmed, baseUrl)
    if (/^https?:\/\/web\.archive\.org\//i.test(normalized)) {
      return normalized
    }
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed
    let baseHost = ''
    try {
      baseHost = new URL(baseUrl).hostname
    } catch {
      baseHost = 'docln.sbs'
    }
    if (parsed.hostname === baseHost) return parsed.href
    return `https://images.weserv.nl/?url=${encodeURIComponent(`${parsed.hostname}${parsed.pathname}${parsed.search}`)}&output=webp`
  } catch {
    return trimmed
  }
}

export function wrapWeservUrl(url: string): string {
  return toProxyImageUrl(url)
}

export function firstImage(fragment: string, baseUrl = BASE_URL): string {
  if (!fragment || typeof fragment !== 'string') return ''
  const imgTags = Array.from(fragment.matchAll(/<img\b[^>]*>/gi))
  for (const match of imgTags) {
    const tag = match[0]
    const srcMatch = tag.match(/(?:data-src|data-bg|src)\s*=\s*(['"])(.*?)\1/i)
    if (srcMatch && srcMatch[2]) {
      const resolved = resolveUrl(srcMatch[2], baseUrl)
      if (resolved) return resolved
    }
  }
  const bgMatch = fragment.match(/background-image\s*:\s*url\((['"]?)([^)'"\s]+)\1\)/i) ||
    fragment.match(/data-bg\s*=\s*(['"])([^'"\s]+)\1/i) ||
    fragment.match(/(?:background-image\s*:\s*url\(|data-bg\s*=\s*['"])([^)'"\s]+)[)'"]?/i)
  if (bgMatch && (bgMatch[2] || bgMatch[1])) {
    return resolveUrl(bgMatch[2] || bgMatch[1], baseUrl)
  }
  return ''
}

async function tryFetchCandidate(
  url: string,
  mode: 'asset' | 'data',
  useDoclnClient: boolean
): Promise<{ value: string | null; unsupportedAsset: boolean }> {
  try {
    if (mode === 'asset') {
      const assetUrl = useDoclnClient
        ? await doclnClient.fetchAssetUrl(url, IMAGE_ACCEPT_HEADERS)
        : await network.fetchAssetUrl(url, {
            headers: IMAGE_ACCEPT_HEADERS,
            credentials: 'omit'
          })
      if (isAssetUrl(assetUrl)) {
        return { value: assetUrl, unsupportedAsset: false }
      }
      return { value: null, unsupportedAsset: false }
    }

    const dataUrl = useDoclnClient
      ? await doclnClient.fetchDataUrl(url, IMAGE_ACCEPT_HEADERS)
      : await network.fetchDataUrl(url, {
          headers: IMAGE_ACCEPT_HEADERS,
          credentials: 'omit'
        })
    if (isDataUrl(dataUrl)) {
      return { value: dataUrl, unsupportedAsset: false }
    }
    return { value: null, unsupportedAsset: false }
  } catch (err) {
    return {
      value: null,
      unsupportedAsset: mode === 'asset' && isUnsupportedAssetUrlError(err)
    }
  }
}

async function fetchImageCandidates(
  normalizedUrl: string,
  trimmed: string,
  baseUrl: string,
  mode: 'asset' | 'data'
): Promise<{ value: string | null; unsupportedAsset: boolean }> {
  // Nếu là link web.archive.org, tải trực tiếp với clean headers (không gửi Referer/Cookie Hako)
  if (/^https?:\/\/web\.archive\.org\//i.test(normalizedUrl)) {
    return tryFetchCandidate(normalizedUrl, mode, false)
  }

  const proxyUrl = toProxyImageUrl(normalizedUrl, baseUrl)

  // 1. Thử tải qua Weserv CDN proxy
  if (proxyUrl && proxyUrl !== normalizedUrl) {
    const res = await tryFetchCandidate(proxyUrl, mode, true)
    if (res.value || res.unsupportedAsset) return res
  }

  // 2. Thử tải trực tiếp từ link normalized
  {
    const res = await tryFetchCandidate(normalizedUrl, mode, true)
    if (res.value || res.unsupportedAsset) return res
  }

  // 3. Thử tải từ link trimmed nếu khác normalized
  if (normalizedUrl !== trimmed) {
    const res = await tryFetchCandidate(trimmed, mode, true)
    if (res.value || res.unsupportedAsset) return res
  }

  // 4. Fallback Web Archive
  const archiveUrl = toArchiveImageUrl(normalizedUrl)
  if (archiveUrl && archiveUrl !== normalizedUrl) {
    const res = await tryFetchCandidate(archiveUrl, mode, false)
    if (res.value || res.unsupportedAsset) return res
  }

  return { value: null, unsupportedAsset: false }
}

export async function fetchImageAsAssetUrl(imageUrl: string, baseUrl = BASE_URL): Promise<string> {
  const trimmed = (imageUrl || '').trim()
  if (!trimmed || isDataUrl(trimmed) || isAssetUrl(trimmed)) return trimmed

  const normalizedUrl = normalizeImageUrl(trimmed, baseUrl)

  // Prefer extension-storage asset URL (novel-ext://...) when supported by host runtime
  if (isHostFetchAssetUrlAvailable()) {
    const assetResult = await fetchImageCandidates(normalizedUrl, trimmed, baseUrl, 'asset')
    if (assetResult.value) {
      return assetResult.value
    }
    if (!assetResult.unsupportedAsset) {
      return normalizedUrl
    }
  }

  // Fallback to base64 data URL only when fetchAssetUrl is unavailable on host runtime
  const dataResult = await fetchImageCandidates(normalizedUrl, trimmed, baseUrl, 'data')
  if (dataResult.value) {
    return dataResult.value
  }

  return normalizedUrl
}

export const fetchImageAsDataUrl = fetchImageAsAssetUrl

export async function proxyBookImages<T extends { book_image?: string }>(
  items: T[],
  concurrency = 8,
  baseUrl = BASE_URL
): Promise<T[]> {
  if (!Array.isArray(items) || items.length === 0) return items
  const result = items.map(item => ({ ...item }))
  let nextIndex = 0

  const worker = async () => {
    while (nextIndex < result.length) {
      const index = nextIndex
      nextIndex += 1
      if (result[index].book_image) {
        result[index].book_image = await fetchImageAsAssetUrl(result[index].book_image!, baseUrl)
      }
    }
  }

  const workerCount = Math.min(concurrency, result.length)
  await Promise.all(Array.from({ length: workerCount }, worker))
  return result
}