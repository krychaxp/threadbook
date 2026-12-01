import JSZip from 'jszip';
import { BookImportError, type ChapterContent } from '../types/book';

export interface ParsedEpubResult {
  title: string;
  author: string;
  chapters: ChapterContent[];
}

function resolveRelativePath(
  baseFilePath: string,
  relativeHref: string
): string {
  const cleanHref = relativeHref.split('#')[0].split('?')[0];
  let decodedHref: string;
  try {
    decodedHref = decodeURIComponent(cleanHref);
  } catch {
    decodedHref = cleanHref;
  }

  if (decodedHref.startsWith('/')) {
    return decodedHref.replace(/^\/+/, '');
  }

  const baseParts = baseFilePath.split('/');
  baseParts.pop(); // remove filename

  for (const part of decodedHref.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parserErr = doc.querySelector('parsererror');
  if (parserErr) {
    return parser.parseFromString(xmlText, 'text/html');
  }
  return doc;
}

function parseHtmlDocument(htmlText: string): Document {
  const parser = new DOMParser();
  // Try text/html which is much more forgiving of quirky EPUB HTML entities
  return parser.parseFromString(htmlText, 'text/html');
}

function findElementsByLocalName(
  root: ParentNode,
  localName: string
): Element[] {
  const target = localName.toLowerCase();
  const all = Array.from(root.querySelectorAll('*'));
  return all.filter(
    (el) => (el.localName || el.tagName).toLowerCase() === target
  );
}

/**
 * Extract clean paragraphs and an optional heading from an EPUB chapter HTML string.
 */
export function extractParagraphsFromHtml(html: string): {
  heading?: string;
  paragraphs: string[];
} {
  const doc = parseHtmlDocument(html);

  // Remove non-content tags
  for (const selector of [
    'script',
    'style',
    'noscript',
    'svg',
    'nav',
    '[hidden]',
  ]) {
    doc.querySelectorAll(selector).forEach((el) => el.remove());
  }

  const body = doc.body ?? doc.documentElement;
  if (!body) return { paragraphs: [] };

  const headingEl = body.querySelector('h1, h2, h3');
  const docTitle = doc
    .querySelector('title')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();
  const heading =
    headingEl?.textContent?.replace(/\s+/g, ' ').trim() ||
    (docTitle && docTitle.length > 0 && docTitle.length <= 120
      ? docTitle
      : undefined);

  const BLOCK_TAGS = new Set([
    'P',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'BLOCKQUOTE',
    'LI',
    'PRE',
    'FIGCAPTION',
  ]);

  const paragraphs: string[] = [];

  const collectText = (node: Element) => {
    const tag = node.tagName.toUpperCase();

    if (BLOCK_TAGS.has(tag)) {
      // If a blockquote or li wraps <p> elements, recurse instead of duplicating
      const hasInnerBlock = Array.from(node.children).some((child) =>
        BLOCK_TAGS.has(child.tagName.toUpperCase())
      );
      if (hasInnerBlock) {
        Array.from(node.children).forEach(collectText);
        return;
      }

      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text) {
        // Avoid repeating the chapter heading if it matches first heading identically and we already use it as chapterTitle
        paragraphs.push(text);
      }
      return;
    }

    // For generic container elements (div, section, article), check if they have block children
    const hasBlockChildren = Array.from(node.children).some(
      (child) =>
        BLOCK_TAGS.has(child.tagName.toUpperCase()) ||
        ['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER'].includes(
          child.tagName.toUpperCase()
        )
    );

    if (hasBlockChildren) {
      Array.from(node.children).forEach(collectText);
    } else if (['DIV', 'SECTION', 'ARTICLE', 'MAIN'].includes(tag)) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text) {
        paragraphs.push(text);
      }
    } else {
      Array.from(node.children).forEach(collectText);
    }
  };

  Array.from(body.children).forEach(collectText);

  // Fallback if body had bare text nodes without block wrappers
  if (paragraphs.length === 0) {
    const rawText = (body.textContent ?? '')
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    paragraphs.push(...rawText);
  }

  return { heading, paragraphs };
}

export async function parseEpubFile(
  buffer: ArrayBuffer,
  fallbackTitle: string,
  onProgress?: (percent: number, message: string) => void
): Promise<ParsedEpubResult> {
  onProgress?.(10, 'Rozpakowywanie archiwum EPUB...');

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new BookImportError(
      'CORRUPTED_FILE',
      'Nie udało się otworzyć pliku EPUB. Plik może być uszkodzony lub zaszyfrowany.'
    );
  }

  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) {
    throw new BookImportError(
      'CORRUPTED_FILE',
      'Nieprawidłowa struktura EPUB (brak pliku META-INF/container.xml).'
    );
  }

  const containerXml = await containerEntry.async('string');
  const containerDoc = parseXml(containerXml);
  const rootfileEl = findElementsByLocalName(containerDoc, 'rootfile')[0];
  const opfPath = rootfileEl?.getAttribute('full-path');

  if (!opfPath || !zip.file(opfPath)) {
    throw new BookImportError(
      'CORRUPTED_FILE',
      'Nie znaleziono manifestu OPF wewnątrz pliku EPUB.'
    );
  }

  onProgress?.(25, 'Odczytywanie spisu treści i metadanych...');

  const opfXml = await zip.file(opfPath)!.async('string');
  const opfDoc = parseXml(opfXml);

  const titleEl = findElementsByLocalName(opfDoc, 'title')[0];
  const creatorEl = findElementsByLocalName(opfDoc, 'creator')[0];
  const bookTitle =
    titleEl?.textContent?.replace(/\s+/g, ' ').trim() || fallbackTitle;
  const author =
    creatorEl?.textContent?.replace(/\s+/g, ' ').trim() || 'Autor nieznany';

  // Build manifest map: id -> { href, mediaType, properties }
  const manifest = new Map<
    string,
    { path: string; mediaType: string; properties: string }
  >();
  for (const item of findElementsByLocalName(opfDoc, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifest.set(id, {
        path: resolveRelativePath(opfPath, href),
        mediaType: item.getAttribute('media-type') ?? '',
        properties: item.getAttribute('properties') ?? '',
      });
    }
  }

  // Extract TOC title map: zipPath -> chapterTitle
  const tocTitles = new Map<string, string>();

  // 1) EPUB 3 nav document
  const navEntry = Array.from(manifest.values()).find((m) =>
    m.properties.split(/\s+/).includes('nav')
  );
  if (navEntry && zip.file(navEntry.path)) {
    const navHtml = await zip.file(navEntry.path)!.async('string');
    const navDoc = parseHtmlDocument(navHtml);
    const tocNav =
      navDoc.querySelector(
        'nav[epub\\:type="toc"], nav[role="doc-toc"], nav'
      ) ?? navDoc.body;
    if (tocNav) {
      for (const a of Array.from(tocNav.querySelectorAll('a[href]'))) {
        const href = a.getAttribute('href');
        const label = a.textContent?.replace(/\s+/g, ' ').trim();
        if (href && label) {
          const resolved = resolveRelativePath(navEntry.path, href);
          if (!tocTitles.has(resolved)) {
            tocTitles.set(resolved, label);
          }
        }
      }
    }
  }

  // 2) EPUB 2 NCX fallback
  if (tocTitles.size === 0) {
    const ncxEntry = Array.from(manifest.values()).find(
      (m) =>
        m.mediaType === 'application/x-dtbncx+xml' ||
        m.path.toLowerCase().endsWith('.ncx')
    );
    if (ncxEntry && zip.file(ncxEntry.path)) {
      const ncxXml = await zip.file(ncxEntry.path)!.async('string');
      const ncxDoc = parseXml(ncxXml);
      for (const navPoint of findElementsByLocalName(ncxDoc, 'navPoint')) {
        const textEl = findElementsByLocalName(navPoint, 'text')[0];
        const contentEl = findElementsByLocalName(navPoint, 'content')[0];
        const src = contentEl?.getAttribute('src');
        const label = textEl?.textContent?.replace(/\s+/g, ' ').trim();
        if (src && label) {
          const resolved = resolveRelativePath(ncxEntry.path, src);
          if (!tocTitles.has(resolved)) {
            tocTitles.set(resolved, label);
          }
        }
      }
    }
  }

  // Read spine order
  const spineRefs = findElementsByLocalName(opfDoc, 'itemref');
  const spinePaths: string[] = [];
  for (const ref of spineRefs) {
    const idref = ref.getAttribute('idref');
    if (!idref) continue;
    const item = manifest.get(idref);
    if (
      item &&
      (item.mediaType.includes('html') || /\.(x?html?|htm)$/i.test(item.path))
    ) {
      spinePaths.push(item.path);
    }
  }

  if (spinePaths.length === 0) {
    throw new BookImportError(
      'EMPTY_BOOK',
      'Plik EPUB nie zawiera żadnych rozdziałów tekstowych.'
    );
  }

  const chapters: ChapterContent[] = [];

  for (let i = 0; i < spinePaths.length; i++) {
    const path = spinePaths[i];
    const zipFile = zip.file(path);
    if (!zipFile) continue;

    const pct = 30 + Math.round(((i + 1) / spinePaths.length) * 55);
    onProgress?.(
      pct,
      `Przetwarzanie rozdziału ${i + 1} z ${spinePaths.length}...`
    );

    const html = await zipFile.async('string');
    const { heading, paragraphs } = extractParagraphsFromHtml(html);
    if (paragraphs.length === 0) continue;

    const chapterTitle =
      tocTitles.get(path) || heading || `Sekcja ${chapters.length + 1}`;

    // Skip single-line cover/title-only bloat if it literally just equals the chapter title
    const filteredParagraphs =
      paragraphs.length > 1 &&
      paragraphs[0].toLowerCase() === chapterTitle.toLowerCase()
        ? paragraphs.slice(1)
        : paragraphs;

    if (filteredParagraphs.length === 0) continue;

    chapters.push({
      chapterTitle,
      chapterIndex: chapters.length,
      paragraphs: filteredParagraphs,
    });
  }

  if (chapters.length === 0) {
    throw new BookImportError(
      'EMPTY_BOOK',
      'Nie znaleziono żadnego tekstu do wyświetlenia w tym pliku EPUB.'
    );
  }

  return {
    title: bookTitle,
    author,
    chapters,
  };
}
