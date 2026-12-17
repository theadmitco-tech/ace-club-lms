'use client';

import { useEffect, useState } from 'react';
import type { ExtendedRecordMap } from 'notion-types';
import { hasV2ReadingContent, isV2NotionHost, v2NotionPublicLinks, v2ReadingPageId } from '@/lib/v2ReadingPreview';
import { NotionRenderer } from 'react-notion-x';
import 'react-notion-x/src/styles.css';
import 'prismjs/themes/prism-tomorrow.css';
import 'katex/dist/katex.min.css';

function getNotionUrl(sourceUrl?: string | null) {
  if (!sourceUrl) return null;

  const iframeSrc = sourceUrl.match(/src=["']([^"']+)["']/i)?.[1];
  const candidate = (iframeSrc ?? sourceUrl).replaceAll('&amp;', '&').trim();

  try {
    const url = new URL(candidate);
    const isNotionHost = isV2NotionHost(url.hostname);

    return url.protocol === 'https:' && isNotionHost ? url.toString() : null;
  } catch {
    return null;
  }
}

type NotionReaderProps = {
  pageId: string; sourceUrl?: string | null; title?: string;
  mode?: 'student' | 'admin-preview'; readingType?: 'pre-read' | 'post-read' | 'material';
  endpoint?: string; allowSourceEmbedFallback?: boolean;
};

export function NotionReader(props: NotionReaderProps) {
  return <NotionReaderContent key={`${props.mode}:${props.pageId}:${props.sourceUrl}:${props.endpoint}`} {...props} />;
}

function NotionReaderContent({
  pageId,
  sourceUrl,
  title = 'Notion pre-read', mode = 'student', readingType = 'pre-read', endpoint, allowSourceEmbedFallback = false,
}: NotionReaderProps) {
  const [recordMap, setRecordMap] = useState<ExtendedRecordMap | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'unpublished' | 'source-fallback'>('loading');
  const [requestKey, setRequestKey] = useState(0);
  const notionUrl = getNotionUrl(sourceUrl);
  const links = notionUrl && v2ReadingPageId(notionUrl) === pageId ? v2NotionPublicLinks(notionUrl) : null;
  // Readings are shown on this site from Notion's published content, so they open in every browser.
  // Notion's own embed is only a fallback when Notion can't be reached from the server.
  const fallbackEmbedUrl = allowSourceEmbedFallback || mode === 'student' ? links?.embed ?? null : null;

  useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    const path = endpoint ?? (mode === 'admin-preview' ? '/api/admin/v2/reading-preview' : '/api/notion');
    fetch(`${path}${path.includes('?') ? '&' : '?'}pageId=${encodeURIComponent(pageId)}`, { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) {
          if (!ignore && response.status === 422 && mode === 'student') {
            setStatus('unpublished');
            return;
          }
          if (!ignore && fallbackEmbedUrl && [422,502,503,504].includes(response.status)) {
            setStatus('source-fallback');
            return;
          }
          throw new Error(`Notion request failed with ${response.status}`);
        }
        const data = await response.json() as ExtendedRecordMap;
        if ((mode === 'admin-preview' || endpoint) && !hasV2ReadingContent(data, pageId)) throw new Error('Reading content is unavailable');
        if (!ignore) {
          setRecordMap(data);
          setStatus('ready');
        }
      })
      .catch(() => {
        if (!ignore) setStatus('failed');
      });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [fallbackEmbedUrl, pageId, requestKey, mode, endpoint]);

  // Some browsers (Safari, private windows) block the storage Notion needs inside another site, and Notion
  // then shows "This page couldn't be found"; the same page opened in its own tab loads normally.
  const embedded = (url: string) => <div>
    <div className="material-inline-notice notion-open-notice" role="note">
      <span>If the page below doesn’t load, open it in a new tab.</span>
      <a className="student-button student-button-secondary" href={links?.page ?? url} target="_blank" rel="noreferrer">Open in a new tab<span aria-hidden="true"> ↗</span></a>
    </div>
    <div className="notion-embed-shell"><iframe className="notion-fallback-embed" src={url} title={title}
      loading="eager" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div>
  </div>;

  if (status === 'source-fallback' && fallbackEmbedUrl) return embedded(fallbackEmbedUrl);

  if (status === 'unpublished') {
    return <div className="material-status material-status-error" role="alert">
      <strong>This {readingType} isn&apos;t available online yet</strong>
      <p>Its Notion page isn&apos;t published, so it can&apos;t be shown here. Please tell the programme team the name of this {readingType}: {title}.</p>
    </div>;
  }

  if (status === 'loading') {
    return <div className="material-status" role="status"><strong>Loading {readingType}</strong><p>Fetching the Notion page…</p></div>;
  }

  if (status === 'failed' || !recordMap) {
    return (
      <div className="material-status material-status-error" role="alert">
        <strong>We couldn&apos;t load this {readingType}</strong>
        <p>Retry the embedded view or open the Notion page in a new tab.</p>
        <div className="material-status-actions">
          <button
            className="student-button"
            type="button"
            onClick={() => {
              setStatus('loading');
              setRequestKey((current) => current + 1);
            }}
          >
            Retry {readingType}
          </button>
          {notionUrl && (
            <a className="student-button student-button-secondary" href={links?.page ?? notionUrl} target="_blank" rel="noreferrer">
              Open in Notion
            </a>
          )}
        </div>
      </div>
    );
  }

  return <NotionRenderer recordMap={recordMap} fullPage={false} darkMode={false} className="custom-notion" />;
}
