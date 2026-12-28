'use strict'

const assert = require('node:assert/strict')
const {
  resolveUrl,
  normalizeImageUrl,
  toProxyImageUrl,
  wrapWeservUrl,
  toArchiveImageUrl,
  firstImage,
  fetchImageAsAssetUrl,
  fetchImageAsDataUrl,
  proxyBookImages,
  parseBookDetailHtml,
  executeSearch,
  fetchBookDetail,
  fetchReviews,
  initExtensionApi,
  resetExtensionApiForTest
} = require('../../dist/index')

module.exports = async function runImageTests() {
  console.log('[Test Scraper Image] Starting image asset URL, proxying, extraction and Web Archive fallback unit tests...')

  // 1. Test URL resolution and normalization
  assert.equal(resolveUrl('/img/cover.jpg', 'https://docln.sbs'), 'https://docln.sbs/img/cover.jpg')
  assert.equal(resolveUrl('//i.hako.vip/novel/c/1.jpg'), 'https://i.hako.vip/novel/c/1.jpg')
  assert.equal(resolveUrl(''), '')

  assert.equal(normalizeImageUrl('//i.hako.vip/novel/c/1.jpg'), 'https://i.hako.vip/novel/c/1.jpg')
  assert.equal(normalizeImageUrl('i2.hako.vip/novel/c/2.jpg'), 'https://i2.hako.vip/novel/c/2.jpg')
  assert.equal(normalizeImageUrl('/covers/test.png', 'https://docln.sbs'), 'https://docln.sbs/covers/test.png')
  assert.equal(normalizeImageUrl('data:image/png;base64,123'), 'data:image/png;base64,123')
  assert.equal(normalizeImageUrl('novel-ext://tok/cover.jpg'), 'novel-ext://tok/cover.jpg')
  assert.equal(normalizeImageUrl('novel-media://tok/cover.jpg'), 'novel-media://tok/cover.jpg')

  // 2. Test toProxyImageUrl and wrapWeservUrl
  const proxied = toProxyImageUrl('https://i.hako.vip/novel/c/1.jpg?v=2')
  assert.equal(proxied, 'https://images.weserv.nl/?url=i.hako.vip%2Fnovel%2Fc%2F1.jpg%3Fv%3D2&output=webp')
  assert.equal(wrapWeservUrl('https://i.hako.vip/novel/c/1.jpg'), 'https://images.weserv.nl/?url=i.hako.vip%2Fnovel%2Fc%2F1.jpg&output=webp')
  assert.equal(toProxyImageUrl('https://docln.sbs/img/logo.png', 'https://docln.sbs'), 'https://docln.sbs/img/logo.png')
  assert.equal(toProxyImageUrl('data:image/webp;base64,xyz'), 'data:image/webp;base64,xyz')
  assert.equal(toProxyImageUrl('novel-ext://tok/cover.jpg'), 'novel-ext://tok/cover.jpg')
  assert.equal(toProxyImageUrl('https://images.weserv.nl/?url=abc'), 'https://images.weserv.nl/?url=abc')

  // 3. Test toArchiveImageUrl (Giải pháp 1)
  const blogspotUrl = 'https://3.bp.blogspot.com/-coc62nTZN9M/WO2v-JFMCuI/AAAAAAAAKBE/Kb8JLmHVElw/w215/series_259.jpg'
  const expectedArchiveUrl = 'https://web.archive.org/web/20210609011352im_/https://3.bp.blogspot.com/-coc62nTZN9M/WO2v-JFMCuI/AAAAAAAAKBE/Kb8JLmHVElw/w215/series_259.jpg'
  assert.equal(toArchiveImageUrl(blogspotUrl), expectedArchiveUrl)
  assert.equal(normalizeImageUrl(blogspotUrl), expectedArchiveUrl)
  assert.equal(resolveUrl(blogspotUrl), expectedArchiveUrl)
  assert.equal(toArchiveImageUrl(''), '')
  assert.equal(toArchiveImageUrl('data:image/png;base64,123'), 'data:image/png;base64,123')
  assert.equal(toArchiveImageUrl('novel-ext://tok/cover.jpg'), 'novel-ext://tok/cover.jpg')
  assert.equal(toArchiveImageUrl(expectedArchiveUrl), expectedArchiveUrl)

  // 4. Test firstImage extraction
  const frag1 = '<div class="head"><img data-src="/img/lazy.jpg" alt="test"></div>'
  assert.equal(firstImage(frag1, 'https://docln.sbs'), 'https://docln.sbs/img/lazy.jpg')
  const frag2 = '<div class="banner" style="background-image: url(\'/img/bg.png\')"></div>'
  assert.equal(firstImage(frag2, 'https://docln.sbs'), 'https://docln.sbs/img/bg.png')

  // 5. Test parseBookDetailHtml with cover extraction fallbacks
  const htmlWithStyle = `
    <div class="series-cover">
      <div class="img-in-ratio" style="background-image: url('https://3.bp.blogspot.com/-coc62nTZN9M/WO2v-JFMCuI/AAAAAAAAKBE/Kb8JLmHVElw/w215/series_259.jpg')"></div>
    </div>
  `
  const detail = parseBookDetailHtml(htmlWithStyle, '259')
  assert.equal(detail.book_image, expectedArchiveUrl)

  // 6. Test fetchImageAsAssetUrl (and backwards-compatible alias) prefers fetchAssetUrl -> novel-ext://...
  assert.equal(fetchImageAsDataUrl, fetchImageAsAssetUrl, 'fetchImageAsDataUrl should remain an alias for fetchImageAsAssetUrl')
  const assetCalls = []
  const dataCalls = []
  resetExtensionApiForTest()
  initExtensionApi({
    version: '1.0.0',
    extension: { id: 'test-image-asset' },
    logger: {
      info: async () => undefined,
      warn: async () => undefined,
      error: async () => undefined
    },
    storage: {
      get: async () => null,
      set: async () => undefined,
      remove: async () => undefined,
      createAssetUrl: async () => null
    },
    network: {
      fetchText: async (url) => {
        const pathname = new URL(url).pathname
        if (pathname === '/tim-kiem-nang-cao') {
          return `
            <div class="thumb-item-flow">
              <div class="thumb_attr series-title"><a href="/truyen/101-asset-book" title="Asset Book">Asset Book</a></div>
              <div class="img-in-ratio" style="background-image: url('https://i.hako.vip/covers/search-cover.jpg')"></div>
            </div>
          `
        }
        if (pathname.endsWith('/danh-gia')) {
          return `
            <div wire:snapshot="{&quot;data&quot;:{&quot;review&quot;:[null,{&quot;key&quot;:99}]}}" class="mt-5">
              <img class="rounded-full" src="https://i.hako.vip/avatars/user99.png">
              <a class="ln-username" href="/thanh-vien/99">Reviewer99</a>
              <span class="text-yellow-400"></span>
              <div class="ln-comment-content">Hay</div>
            </div>
          `
        }
        return `
          <html><body>
            <h1 class="series-name"><a href="/truyen/101-asset-book">Asset Book</a></h1>
            <div class="series-cover"><div class="img-in-ratio" style="background-image: url('https://i.hako.vip/covers/detail-cover.jpg')"></div></div>
            <div class="summary-content"><p>Summary</p></div>
          </body></html>
        `
      },
      fetchJson: async () => ({}),
      fetchAssetUrl: async (url) => {
        assetCalls.push(url)
        if (url.includes('direct-only.jpg') && url.includes('images.weserv.nl')) {
          throw new Error('404 on weserv')
        }
        if (url.includes('always-broken.jpg')) {
          throw new Error('404 Not Found')
        }
        if (url.startsWith('https://web.archive.org/')) {
          return 'novel-ext://mock-token/archive-cover.jpg'
        }
        if (url.includes('user99.png')) {
          return 'novel-ext://mock-token/user99.png'
        }
        if (url.includes('detail-cover.jpg')) {
          return 'novel-ext://mock-token/detail-cover.jpg'
        }
        if (url.includes('search-cover.jpg')) {
          return 'novel-ext://mock-token/search-cover.jpg'
        }
        return 'novel-ext://mock-token/mock-image.webp'
      },
      fetchDataUrl: async (url) => {
        dataCalls.push(url)
        return 'data:image/webp;base64,shouldNotBeUsed'
      }
    }
  })

  // Already-converted URLs pass through without network calls
  assert.equal(await fetchImageAsAssetUrl('novel-ext://existing/img.png'), 'novel-ext://existing/img.png')
  assert.equal(await fetchImageAsAssetUrl('data:image/png;base64,abc'), 'data:image/png;base64,abc')
  assert.equal(assetCalls.length, 0)

  // Weserv -> direct fallback using fetchAssetUrl (never falls back to fetchDataUrl)
  const directFallbackAsset = await fetchImageAsAssetUrl('https://i.hako.vip/covers/direct-only.jpg')
  assert.equal(directFallbackAsset, 'novel-ext://mock-token/mock-image.webp')
  assert.ok(assetCalls.some(u => u.includes('images.weserv.nl')), 'Should try weserv first with fetchAssetUrl')
  assert.ok(assetCalls.some(u => u === 'https://i.hako.vip/covers/direct-only.jpg'), 'Should fallback to direct normalized URL with fetchAssetUrl')
  assert.equal(dataCalls.length, 0, 'Should NOT call fetchDataUrl when fetchAssetUrl is available')

  // Blogspot -> web.archive.org using fetchAssetUrl
  const archiveAsset = await fetchImageAsAssetUrl(blogspotUrl)
  assert.equal(archiveAsset, 'novel-ext://mock-token/archive-cover.jpg')
  assert.equal(dataCalls.length, 0)

  // HTTP 404 across all candidates when fetchAssetUrl IS supported returns normalized URL without falling back to fetchDataUrl
  const brokenAsset = await fetchImageAsAssetUrl('https://i.hako.vip/covers/always-broken.jpg')
  assert.equal(brokenAsset, 'https://i.hako.vip/covers/always-broken.jpg')
  assert.equal(dataCalls.length, 0, 'Should NOT fall back to fetchDataUrl on HTTP 404 when host supports fetchAssetUrl')

  // End-to-end search, bookDetail, and reviews return novel-ext://... for book_image & avatar
  const searchRes = await executeSearch({ query: 'asset' }, 1, 20)
  assert.equal(searchRes.items[0].book_image, 'novel-ext://mock-token/search-cover.jpg', 'search book_image must use novel-ext:// asset URL')

  const detailRes = await fetchBookDetail('truyen/101-asset-book')
  assert.equal(detailRes.book_image, 'novel-ext://mock-token/detail-cover.jpg', 'bookDetail book_image must use novel-ext:// asset URL')

  const reviewsRes = await fetchReviews('truyen/101-asset-book')
  assert.equal(reviewsRes[0].avatar, 'novel-ext://mock-token/user99.png', 'review avatar must use novel-ext:// asset URL')
  assert.equal(dataCalls.length, 0, 'fetchDataUrl must never be called when host provides fetchAssetUrl')

  // 7. Test fallback to fetchDataUrl when fetchAssetUrl is NOT available on host runtime
  const fetchedCalls = []
  resetExtensionApiForTest()
  initExtensionApi({
    version: '1.0.0',
    extension: { id: 'test-image-legacy' },
    logger: {
      info: async () => undefined,
      warn: async () => undefined,
      error: async () => undefined
    },
    storage: {
      get: async () => null,
      set: async () => undefined,
      remove: async () => undefined,
      createAssetUrl: async () => null
    },
    network: {
      fetchText: async () => `
        <div wire:snapshot="{&quot;data&quot;:{&quot;review&quot;:[null,{&quot;key&quot;:100}]}}" class="mt-5">
          <img class="rounded-full" src="https://i.hako.vip/avatars/legacy.png">
          <a class="ln-username" href="/thanh-vien/100">LegacyUser</a>
          <span class="text-yellow-400"></span>
          <div class="ln-comment-content">OK</div>
        </div>
      `,
      fetchJson: async () => ({}),
      fetchDataUrl: async (url) => {
        fetchedCalls.push(url)
        if (url.startsWith('https://web.archive.org/')) {
          return 'data:image/jpeg;base64,mockArchiveJpegData'
        }
        if (url.includes('images.weserv.nl') || url.includes('blogspot.com')) {
          throw new Error('403 Forbidden on direct / 404 on weserv')
        }
        return 'data:image/webp;base64,mockData'
      }
    }
  })

  const blogspotResult = await fetchImageAsDataUrl(blogspotUrl)
  assert.equal(blogspotResult, 'data:image/jpeg;base64,mockArchiveJpegData', 'fetchImageAsDataUrl should fall back to fetchDataUrl via Web Archive when fetchAssetUrl is unavailable')
  assert.ok(fetchedCalls.some(u => u.startsWith('https://web.archive.org/')), 'Should have queried web.archive.org')

  // proxyBookImages worker pool on legacy host
  const bookItems = [
    { book_id: '1', book_image: blogspotUrl },
    { book_id: '2', book_image: 'https://i.hako.vip/covers/book2.jpg' },
    { book_id: '3', book_image: '' }
  ]
  const proxiedBooks = await proxyBookImages(bookItems, 2)
  assert.equal(proxiedBooks.length, 3)
  assert.equal(proxiedBooks[0].book_image, 'data:image/jpeg;base64,mockArchiveJpegData')
  assert.equal(proxiedBooks[1].book_image, 'data:image/webp;base64,mockData')
  assert.equal(proxiedBooks[2].book_image, '')

  // review avatar fallback on legacy host
  const legacyReviews = await fetchReviews('truyen/101-legacy-book')
  assert.equal(legacyReviews[0].avatar, 'data:image/webp;base64,mockData')

  // 8. Test fallback to fetchDataUrl when host fetchAssetUrl rejects with unsupported channel error
  resetExtensionApiForTest()
  initExtensionApi({
    version: '1.0.0',
    extension: { id: 'test-image-unsupported-channel' },
    logger: { info: async () => undefined, warn: async () => undefined, error: async () => undefined },
    storage: { get: async () => null, set: async () => undefined, remove: async () => undefined, createAssetUrl: async () => null },
    network: {
      fetchText: async () => '',
      fetchJson: async () => ({}),
      fetchAssetUrl: async () => {
        throw new Error('Unsupported channel: network:fetchAssetUrl')
      },
      fetchDataUrl: async () => 'data:image/webp;base64,fallbackData'
    }
  })
  const unsupportedFallback = await fetchImageAsAssetUrl('https://i.hako.vip/covers/fallback.jpg')
  assert.equal(unsupportedFallback, 'data:image/webp;base64,fallbackData')

  console.log('[Test Scraper Image] All image unit tests passed! 🙀')
}
