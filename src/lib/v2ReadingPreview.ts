/** Notion addresses: notion.so, the newer notion.com app address and public notion.site workspaces. */
export const isV2NotionHost = (host: string) => ['notion.so', 'notion.site', 'notion.com'].some(domain => host === domain || host.endsWith(`.${domain}`));

/** The public site of the course workspace, used for links copied from the Notion app, which need a Notion login. */
export const V2_NOTION_PUBLIC_SITE = 'nebula-darkness-356.notion.site';

/**
 * Public addresses of a published Notion page: the embed for the course page and the page itself for a
 * new tab. Links from the Notion app (notion.so, app.notion.com) open only for workspace members, so
 * they are mapped to the workspace's public site.
 */
export function v2NotionPublicLinks(source: string): { embed: string; page: string } | null {
  const id = v2ReadingPageId(source);
  if (!id) return null;
  const host = new URL(source).hostname;
  const site = host.endsWith('.notion.site') ? host : V2_NOTION_PUBLIC_SITE;
  return { embed: `https://${site}/ebd//${id}`, page: `https://${site}/${id}` };
}

/** Recognized Notion URLs supply candidate identifiers; provider content is validated separately. */
export function v2ReadingPageId(source: string): string | null {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || !isV2NotionHost(url.hostname)) return null;
    // Legacy public embeds retain their source URL; only the candidate page ID
    // reaches the provider API, whose response must validate the actual page.
    if (url.pathname.split('/').includes('ebd')) {
      const embedded = url.pathname.match(/^\/ebd\/{1,2}([a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i);
      return embedded ? embedded[1].replaceAll('-', '').toLowerCase() : null;
    }
    const ids = url.pathname.split('/').map((part) => part.match(/(?:^|-)([a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i)?.[1])
      .filter((id): id is string => Boolean(id));
    return ids.length === 1 ? ids[0].replaceAll('-', '').toLowerCase() : null;
  } catch { return null; }
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A missing, deleted or empty page must not be reported as a rendered preview. */
export function hasV2ReadingContent(value: unknown, pageId: string): boolean {
  if (!/^[a-f0-9]{32}$/.test(pageId) || !object(value) || !object(value.block)) return false;
  const blocks = value.block;
  const root = Object.values(blocks).find((entry) => object(entry) && object(entry.value)
    && typeof entry.value.id === 'string' && entry.value.id.replaceAll('-', '').toLowerCase() === pageId);
  if (!object(root) || !object(root.value) || root.value.type !== 'page' || root.value.alive === false
    || !Array.isArray(root.value.content) || root.value.content.length === 0) return false;
  const visited = new Set<string>();
  const containsContent = (key: unknown): boolean => {
    if (typeof key !== 'string' || visited.has(key) || !object(blocks[key]) || !object(blocks[key].value)) return false;
    visited.add(key);
    const block = blocks[key].value;
    if (block.alive === false || typeof block.type !== 'string') return false;
    const properties = object(block.properties) ? Object.values(block.properties) : [];
    const hasText = properties.some((parts) => Array.isArray(parts) && parts.some((part) =>
      Array.isArray(part) && typeof part[0] === 'string' && part[0].trim().length > 0));
    const hasImage = block.type === 'image' && object(block.format)
      && typeof block.format.display_source === 'string' && block.format.display_source.trim().length > 0;
    return hasText || hasImage || (Array.isArray(block.content) && block.content.some(containsContent));
  };
  return root.value.content.some(containsContent);
}
