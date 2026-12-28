'use strict'

const assert = require('node:assert/strict')
const {
  HAKO_CATEGORIES,
  parseCategoriesFromHtml,
  getFilterOptions,
  executeSearch,
  initExtensionApi,
  resetExtensionApiForTest
} = require('../../dist/index')

module.exports = async function runSearchTests() {
  console.log('[Test Scraper Search] Starting selectgenres filter parsing & seriestype unit tests...')

  // 1. Reproduce real Hako /tim-kiem-nang-cao HTML with status, sapxep, seriestype and search-gerne
  const realHakoAdvancedSearchHtml = `
    <div class="search-advance" style="display: block">
      <div class="row">
        <div class="col-12 col-md-4 col-lg-2">
          <div class="search-status-name">Tình trạng</div>
          <select class="form-control" name="status">
            <option value="0" selected>Tất cả</option>
            <option value="1">Đang tiến hành</option>
            <option value="2">Tạm ngưng</option>
            <option value="3">Hoàn thành</option>
          </select>
        </div>
        <div class="col-12 col-md-4 col-lg-2">
          <div class="search-status-name">Sắp xếp</div>
          <select class="form-control" name="sapxep">
            <option value="" selected>Tên A-Z</option>
            <option value="tentruyenza">Tên Z-A</option>
            <option value="capnhat">Mới cập nhật</option>
            <option value="truyenmoi">Mới đăng</option>
            <option value="top">Lượt xem</option>
            <option value="topthang">Top tháng</option>
            <option value="theodoi">Theo dõi</option>
            <option value="sotu">Số từ</option>
          </select>
        </div>
        <div class="col-12 col-md-4 col-lg-2">
          <div class="search-status-name">Loại truyện</div>
          <div>
            <label><input type="radio" name="seriestype" value="0" checked> Tất cả</label>
            <label><input type="radio" name="seriestype" value="1"> Truyện dịch</label>
            <label><input type="radio" name="seriestype" value="2"> AI dịch</label>
            <label><input type="radio" name="seriestype" value="3"> Sáng tác</label>
          </div>
        </div>
        <div class="search-gerne col-12">
          <div class="search-gerne_name">Thể loại</div>
          <div class="row">
            <div class="search-gerne_item include">
              <label class="genre_label" data-genre-id="1" }}>
                <span class="gerne-icon"><i class="far fa-square" aria-hidden="true"></i></span>
                <span class="gerne-name">Action</span>
              </label>
            </div>
            <div class="search-gerne_item include">
              <label class="genre_label" data-genre-id="49" }}>
                <span class="gerne-icon"><i class="far fa-square" aria-hidden="true"></i></span>
                <span class="gerne-name">Adapted to Anime</span>
              </label>
            </div>
            <div class="search-gerne_item include">
              <label class="genre_label" data-genre-id="2" }}>
                <span class="gerne-icon"><i class="far fa-square" aria-hidden="true"></i></span>
                <span class="gerne-name">Adventure</span>
              </label>
            </div>
            <div class="search-gerne_item include">
              <label class="genre_label" data-genre-id="3" }}>
                <span class="gerne-icon"><i class="far fa-square" aria-hidden="true"></i></span>
                <span class="gerne-name">Comedy</span>
              </label>
            </div>
            <div class="search-gerne_item include">
              <label class="genre_label" data-genre-id="6" }}>
                <span class="gerne-icon"><i class="far fa-square" aria-hidden="true"></i></span>
                <span class="gerne-name">Fantasy</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  `

  const parsedGenres = parseCategoriesFromHtml(realHakoAdvancedSearchHtml)
  assert.deepEqual(
    parsedGenres,
    [
      { label: 'Action', value: '1' },
      { label: 'Adapted to Anime', value: '49' },
      { label: 'Adventure', value: '2' },
      { label: 'Comedy', value: '3' },
      { label: 'Fantasy', value: '6' }
    ],
    'parseCategoriesFromHtml must return ONLY real genres including Action (1), Adventure (2), Comedy (3) with zero status/sort/seriestype leakage'
  )

  const forbiddenLabels = [
    'Tất cả',
    'Đang tiến hành',
    'Tạm ngưng',
    'Hoàn thành',
    'Tên A-Z',
    'Tên Z-A',
    'Mới cập nhật',
    'Mới đăng',
    'Lượt xem',
    'Top tháng',
    'Theo dõi',
    'Số từ',
    'Truyện dịch',
    'AI dịch',
    'Sáng tác'
  ]
  for (const forbidden of forbiddenLabels) {
    assert.equal(
      parsedGenres.some(opt => opt.label === forbidden),
      false,
      `Non-genre option "${forbidden}" must never leak into selectgenres`
    )
  }

  // 2. Compatibility with legacy test fixture markup
  const legacyFixtureHtml = `
    <div class="search-advance">
      <div class="search-advance_genre" data-genre-id="1">Action</div>
      <div class="search-advance_genre" data-genre-id="8">Harem</div>
    </div>
  `
  assert.deepEqual(parseCategoriesFromHtml(legacyFixtureHtml), [
    { label: 'Action', value: '1' },
    { label: 'Harem', value: '8' }
  ])

  // 3. Fallback to HAKO_CATEGORIES when HTML has only status/sort selects and no genre elements
  const noGenresHtml = `
    <div class="search-advance">
      <select name="status">
        <option value="0">Tất cả</option>
        <option value="1">Đang tiến hành</option>
      </select>
    </div>
  `
  assert.deepEqual(parseCategoriesFromHtml(noGenresHtml), HAKO_CATEGORIES)

  // 4. Test getFilterOptions and executeSearch (including seriestype forwarding)
  const requestedUrls = []
  resetExtensionApiForTest()
  initExtensionApi({
    version: '1.0.0',
    extension: { id: 'test-search' },
    logger: { info: async () => undefined, warn: async () => undefined, error: async () => undefined },
    storage: { get: async () => null, set: async () => undefined, remove: async () => undefined, createAssetUrl: async () => null },
    network: {
      fetchText: async (url) => {
        requestedUrls.push(url)
        return realHakoAdvancedSearchHtml
      },
      fetchJson: async () => ({}),
      fetchAssetUrl: async () => 'novel-ext://mock-token/cover.jpg',
      fetchDataUrl: async () => 'data:image/jpeg;base64,Y292ZXI='
    }
  })

  const selectGenresRes = await getFilterOptions({ fieldId: 'selectgenres' })
  assert.deepEqual(selectGenresRes.options, [
    { label: 'Action', value: '1' },
    { label: 'Adapted to Anime', value: '49' },
    { label: 'Adventure', value: '2' },
    { label: 'Comedy', value: '3' },
    { label: 'Fantasy', value: '6' }
  ])

  const filteredRejectRes = await getFilterOptions({ fieldId: 'rejectgenres', query: 'com' })
  assert.deepEqual(filteredRejectRes.options, [{ label: 'Comedy', value: '3' }])

  requestedUrls.length = 0
  await executeSearch(
    {
      title: 'Overlord',
      author: 'Maruyama',
      illustrator: 'so-bin',
      selectgenres: ['1', '6'],
      rejectgenres: ['3'],
      status: '1',
      seriestype: '3',
      sapxep: 'capnhat'
    },
    2,
    20
  )
  const searchUrl = new URL(requestedUrls[0])
  assert.equal(searchUrl.pathname, '/tim-kiem-nang-cao')
  assert.equal(searchUrl.searchParams.get('title'), 'Overlord')
  assert.equal(searchUrl.searchParams.get('author'), 'Maruyama')
  assert.equal(searchUrl.searchParams.get('illustrator'), 'so-bin')
  assert.equal(searchUrl.searchParams.get('selectgenres'), '1,6')
  assert.equal(searchUrl.searchParams.get('rejectgenres'), '3')
  assert.equal(searchUrl.searchParams.get('status'), '1')
  assert.equal(searchUrl.searchParams.get('seriestype'), '3')
  assert.equal(searchUrl.searchParams.get('sapxep'), 'capnhat')
  assert.equal(searchUrl.searchParams.get('page'), '2')

  // Default seriestype should be '0' when omitted
  requestedUrls.length = 0
  await executeSearch({ query: 'test' }, 1, 20)
  const defaultSearchUrl = new URL(requestedUrls[0])
  assert.equal(defaultSearchUrl.searchParams.get('seriestype'), '0')
  assert.equal(defaultSearchUrl.searchParams.get('status'), '0')

  console.log('[Test Scraper Search] All search & filter unit tests passed! 🚀')
}
