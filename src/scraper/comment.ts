import { parseHTML } from 'linkedom'
import { logger } from '../utilities'
import { BASE_URL, doclnClient } from './client'
import { resolveBookUrl } from './bookDetail'
import { parseHakoDate, parseInteger, resolveChapterUrl } from './chapter'
import { normalizeImageUrl, wrapWeservUrl } from './image'
import { ensureChapterCommentState } from './livewire'


function processContentImages(contentEl: Element | null): string {
  if (!contentEl) return ''
  const imgs = Array.from(contentEl.querySelectorAll('img'))
  imgs.forEach(img => {
    const rawSrc = img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-original') || ''
    if (rawSrc) {
      const normalized = normalizeImageUrl(rawSrc)
      const weserv = wrapWeservUrl(normalized)
      img.setAttribute('src', weserv)
    }
  })
  return contentEl.textContent?.trim() || contentEl.innerHTML?.trim() || ''
}

function parseSingleCommentItem(itemEl: Element, _roomId: number | string = 0): ScraperComment {
  const commentIdAttr = itemEl.getAttribute('data-comment') || itemEl.getAttribute('id')?.replace(/^ln-comment-/, '')
  const socket_id = commentIdAttr ? String(commentIdAttr) : undefined

  const usernameEl = itemEl.querySelector('.ln-username')
  const user_name = usernameEl?.textContent?.trim() || 'Vô danh'
  const userHref = usernameEl?.getAttribute('href') || ''
  const userMatch = userHref.match(/\/thanh-vien\/(\d+)/)
  const user_id = userMatch ? String(userMatch[1]) : undefined

  const imgEl = itemEl.querySelector('img')
  let rawAvatar = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || ''
  if (!rawAvatar) rawAvatar = '/img/noava.png'

  const normalizedAvatar = normalizeImageUrl(rawAvatar)
  const avatar = wrapWeservUrl(normalizedAvatar)

  const contentEl = itemEl.querySelector('.ln-comment-content')
  const content = processContentImages(contentEl)

  const timeEl = itemEl.querySelector('time.timeago')
  const dateAttr = timeEl?.getAttribute('datetime') || timeEl?.getAttribute('title') || timeEl?.textContent || ''
  const created_at = parseHakoDate(dateAttr)

  const likeEl = itemEl.querySelector('.likecount')
  const total_like = parseInteger(likeEl?.textContent || '0')

  const doLikeEl = itemEl.querySelector('.do-like')
  const is_like = doLikeEl?.classList.contains('liked') || false

  const chapLinkEl = itemEl.querySelector('span.text-sm a[href*="/c"]')
  let chapter_ref = chapLinkEl?.getAttribute('href') || null
  const chapter_title = chapLinkEl?.textContent?.trim() || null
  let chapter_id: string | undefined
  if (chapter_ref) {
    if (chapter_ref.startsWith('http://') || chapter_ref.startsWith('https://')) {
      try {
        chapter_ref = new URL(chapter_ref).pathname
      } catch {}
    }
    chapter_id = chapter_ref.replace(/^\/+/, '')
  }

  const commentObj: ScraperComment = {
    ...(socket_id !== undefined ? { socket_id } : {}),
    ...(user_id !== undefined ? { user_id } : {}),
    user_name,
    avatar,
    content,
    created_at,
    total_like,
    total_reply: 0,
    is_like,
    replies: [],
    ...(chapter_id !== undefined ? { chapter_id } : {}),
    ...(chapter_title ? { chapter_name: chapter_title } : {})
  }

  return commentObj
}

export function parseCommentGroupHtml(html: string, roomId: number | string = 0): ScraperComment[] {
  if (!html || !html.trim()) return []

  const { document } = parseHTML(`<div>${html}</div>`)
  const groups = Array.from(document.querySelectorAll('.ln-comment-group'))
  const comments: ScraperComment[] = []

  if (groups.length === 0) {
    const items = Array.from(document.querySelectorAll('.ln-comment-item'))
    items.forEach(item => {
      comments.push(parseSingleCommentItem(item, roomId))
    })
    return comments
  }

  for (const group of groups) {
    const parentItem = group.querySelector('.ln-comment-item')
    if (!parentItem) continue

    const parentComment = parseSingleCommentItem(parentItem, roomId)

    const replyContainer = group.querySelector('.ln-comment-reply')
    if (replyContainer) {
      const replyItems = Array.from(replyContainer.querySelectorAll('.ln-comment-item'))
      const replies: ScraperComment[] = replyItems.map(item => parseSingleCommentItem(item, roomId))
      parentComment.replies = replies
      parentComment.total_reply = replies.length
    }

    comments.push(parentComment)
  }

  return comments
}

export async function fetchCsrfToken(targetPath: string): Promise<{ token: string; html: string }> {
  try {
    const html = await doclnClient.fetchText(targetPath)
    const { document } = parseHTML(html)
    const metaToken = document.querySelector('meta[name="csrf-token"]')
    let token = metaToken?.getAttribute('content') || ''
    if (!token) {
      const match = html.match(/csrf-token['"]\s*content=['"]([^'"]+)['"]/i) ||
                    html.match(/_token\s*=\s*['"]([^'"]+)['"]/i)
      if (match && match[1]) token = match[1]
    }

    if (!doclnClient.getStoredCookies() && typeof globalThis.fetch === 'function') {
      try {
        const { fetchCsrfTokenAndSession } = await import('./auth')
        const sessionRes = await fetchCsrfTokenAndSession()
        if (sessionRes.csrfToken) {
          token = sessionRes.csrfToken
        }
      } catch (sessionErr) {
        await logger.warn('[Comment] fetchCsrfTokenAndSession fallback failed:', sessionErr)
      }
    }

    return { token, html }
  } catch (err) {
    await logger.warn('[Comment] Failed to fetch CSRF token page:', err)
    return { token: '', html: '' }
  }
}

export async function fetchRepliesForComment(
  parentComment: ScraperComment,
  token: string,
  targetPath: string,
  roomId: number | string = 0
): Promise<void> {
  if (!parentComment.replies) parentComment.replies = []
  let offset = parentComment.replies.length
  if (offset === 0) return

  let lastReplyId = parentComment.replies[parentComment.replies.length - 1]?.socket_id || 0
  let maxLoop = 10

  const refererUrl = `${BASE_URL}${targetPath}`
  const customHeaders: Record<string, string> = {
    'Referer': refererUrl,
    'Origin': BASE_URL,
    'X-Requested-With': 'XMLHttpRequest'
  }
  if (token) {
    customHeaders['X-CSRF-TOKEN'] = token
    customHeaders['X-XSRF-TOKEN'] = token
  }

  while (maxLoop > 0) {
    maxLoop--
    try {
      const resp = await doclnClient.postForm<{ status?: string; html?: string; remaining?: number }>(
        '/comment/fetch_reply',
        {
          _token: token,
          parent_id: String(parentComment.socket_id),
          offset: String(offset),
          after: String(lastReplyId)
        },
        customHeaders
      )

      if (!resp || resp.status !== 'success' || !resp.html) break

      const newReplies = parseCommentGroupHtml(resp.html, roomId)
      if (newReplies.length === 0) break

      for (const reply of newReplies) {
        if (!parentComment.replies.some(r => r.socket_id === reply.socket_id)) {
          parentComment.replies.push(reply)
        }
      }

      offset = parentComment.replies.length
      lastReplyId = parentComment.replies[parentComment.replies.length - 1]?.socket_id ?? 0

      if (!resp.remaining || resp.remaining <= 0) break
    } catch (err) {
      await logger.warn(`[Comment] Error fetching replies for comment ${parentComment.socket_id}:`, err)
      break
    }
  }

  parentComment.total_reply = parentComment.replies.length
}

function extractTotalCommentsFromHtml(html: string): number | undefined {
  if (!html || !html.trim()) return undefined
  try {
    const { document } = parseHTML(html)
    const countEl = document.querySelector('.comments-count')
    if (countEl && countEl.textContent) {
      const text = countEl.textContent.trim()
      if (/\d/.test(text)) {
        return parseInteger(text)
      }
    }
  } catch {}

  const match = html.match(/class=["'][^"']*comments-count[^"']*["'][^>]*>\s*\(([\d,.]+)\)\s*</i) ||
                html.match(/Bình luận\s*<span[^>]*class=["'][^"']*comments-count[^"']*["'][^>]*>\s*\(([\d,.]+)\)\s*</i)
  if (match && match[1]) {
    return parseInteger(match[1])
  }
  return undefined
}

export function parseTotalCommentsFromHtml(html: string): number {
  return extractTotalCommentsFromHtml(html) ?? 0
}

export async function fetchComments(request: ScraperBookDetailRequest): Promise<ScraperCommentsPage> {
  const page = request.page || 1
  const isChapterTarget = request.commentTarget === 'chapter' || Boolean(request.targetRef)

  let type: 'series' | 'chapter' = 'series'
  let typeId = 0
  let targetPath = ''

  if (isChapterTarget && request.targetRef) {
    type = 'chapter'
    targetPath = await resolveChapterUrl(request.targetRef)
    const chapMatch = request.targetRef.match(/\/c(\d+)/) || request.targetRef.match(/c(\d+)/) || request.targetRef.match(/(\d+)/)
    if (chapMatch) typeId = parseInt(chapMatch[1], 10)
  } else {
    type = 'series'
    targetPath = await resolveBookUrl(request.bookRef)
    const bookMatch = request.bookRef.match(/\/truyen\/(\d+)/) || request.bookRef.match(/(\d+)/)
    if (bookMatch) typeId = parseInt(bookMatch[1], 10)
  }

  const { token, html: pageHtml } = await fetchCsrfToken(targetPath)

  if (type === 'series') {
    const hideChapterComments = request.commentScope === 'series'
    try {
      await ensureChapterCommentState(targetPath, hideChapterComments, pageHtml)
    } catch (err) {
      await logger.warn('[Comment] ensureChapterCommentState failed, proceeding with fallback filtering:', err)
    }
  }

  if (!typeId && pageHtml) {
    const { document } = parseHTML(pageHtml)
    const canonicalLink = document.querySelector('link[rel="canonical"], meta[property="og:url"]')
    if (canonicalLink) {
      const href = canonicalLink.getAttribute('href') || canonicalLink.getAttribute('content') || ''
      const match = type === 'chapter'
        ? (href.match(/\/c(\d+)/) || href.match(/c(\d+)/))
        : (href.match(/\/truyen\/(\d+)/) || href.match(/(\d+)/))
      if (match) typeId = parseInt(match[1], 10)
    }
  }

  let totalCommentsCount: number | undefined
  if (pageHtml) {
    totalCommentsCount = extractTotalCommentsFromHtml(pageHtml)
  }

  const refererUrl = `${BASE_URL}${targetPath}`
  const customHeaders: Record<string, string> = {
    'Referer': refererUrl,
    'Origin': BASE_URL,
    'X-Requested-With': 'XMLHttpRequest'
  }
  if (token) {
    customHeaders['X-CSRF-TOKEN'] = token
    customHeaders['X-XSRF-TOKEN'] = token
  }

  if (request.parentRef) {
    const parentId = request.parentRef
    try {
      const resp = await doclnClient.postForm<{ status?: string; html?: string; remaining?: number }>(
        '/comment/fetch_reply',
        {
          _token: token,
          parent_id: String(parentId),
          offset: String((page - 1) * 10),
          after: '0'
        },
        customHeaders
      )
      if (resp && resp.status === 'success' && resp.html) {
        const replies = parseCommentGroupHtml(resp.html, typeId)
        const remaining = typeof resp.remaining === 'number' && resp.remaining > 0 ? resp.remaining : 0
        const replyPageSize = replies.length || 10
        const totalReplyItems = (page - 1) * 10 + replies.length + remaining
        return {
          data: replies,
          pagination: {
            page,
            pageSize: replyPageSize,
            totalItems: totalReplyItems,
            totalPages: Math.max(1, Math.ceil(totalReplyItems / replyPageSize)),
            hasNextPage: remaining > 0
          }
        }
      }
    } catch (err) {
      await logger.warn(`[Comment] Error fetching replies for parentRef ${parentId}:`, err)
    }
    return {
      data: [],
      pagination: {
        page,
        pageSize: 10,
        totalItems: page === 1 ? 0 : (page - 1) * 10,
        totalPages: page,
        hasNextPage: false
      }
    }
  }

  let jsonResp: { status?: string; html?: string } = {}
  try {
    jsonResp = await doclnClient.postForm<{ status?: string; html?: string }>(
      '/comment/ajax_paging',
      {
        _token: token,
        type,
        type_id: String(typeId),
        page: String(page)
      },
      customHeaders
    )
  } catch (err: any) {
    const errStr = String(err?.message || err)
    if (errStr.includes('419') || errStr.includes('429') || errStr.includes('403')) {
      await logger.warn(`[Comment] HTTP error detected (${errStr}), retrying with fresh token & session...`)
      let freshToken = ''
      try {
        const { fetchCsrfTokenAndSession } = await import('./auth')
        const freshSession = await fetchCsrfTokenAndSession()
        freshToken = freshSession.csrfToken
      } catch {}

      if (!freshToken) {
        const fresh = await fetchCsrfToken(targetPath)
        freshToken = fresh.token
      }

      if (freshToken) {
        customHeaders['X-CSRF-TOKEN'] = freshToken
        customHeaders['X-XSRF-TOKEN'] = freshToken
        try {
          jsonResp = await doclnClient.postForm<{ status?: string; html?: string }>(
            '/comment/ajax_paging',
            {
              _token: freshToken,
              type,
              type_id: String(typeId),
              page: String(page)
            },
            customHeaders
          )
        } catch (retryErr) {
          await logger.warn(`[Comment] Retry ajax_paging failed for ${type} ${typeId}:`, retryErr)
        }
      }
    } else {
      await logger.warn(`[Comment] ajax_paging request failed for ${type} ${typeId}:`, err)
    }
  }

  let comments = parseCommentGroupHtml(jsonResp.html || '', typeId)

  if (type === 'series' && request.commentScope === 'series') {
    comments = comments.filter(c => c.chapter_id === undefined)
  }

  for (const comment of comments) {
    if (comment.replies && comment.replies.length > 0) {
      await fetchRepliesForComment(comment, token, targetPath, typeId)
    }
  }

  let hasNextPage = comments.length >= 10
  if (jsonResp.html) {
    const { document } = parseHTML(`<div>${jsonResp.html}</div>`)
    const nextEl = document.querySelector('.paging_item.next, .paging_prevnext.next, .pagination_wrap .next, .pagination .next, a.next')
    if (nextEl) {
      hasNextPage = !nextEl.classList.contains('disabled')
    } else {
      const pageLinks = Array.from(document.querySelectorAll('.pagination a, .pagination_wrap a, .paging_simple a'))
      for (const link of pageLinks) {
        const href = link.getAttribute('href') || ''
        const pageMatch = href.match(/page=(\d+)/)
        if (pageMatch && parseInt(pageMatch[1], 10) > page) {
          hasNextPage = true
          break
        }
      }
    }
  }

  const pageSize = comments.length || 10
  const pagination: ScraperPagination = {
    page,
    pageSize,
    hasNextPage,
    ...(totalCommentsCount !== undefined ? {
      totalItems: totalCommentsCount,
      totalPages: Math.max(1, Math.ceil(totalCommentsCount / pageSize))
    } : {})
  }

  return {
    data: comments,
    pagination
  }
}