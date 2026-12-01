import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_READER_SETTINGS } from '../db/database';
import { LibraryView } from '../components/LibraryView';
import { ProfileView } from '../components/ProfileView';
import {
  GITHUB_ISSUES_URL,
  GITHUB_NEW_ISSUE_URL,
  GITHUB_REPO_URL,
} from '../lib/links';

const roots: Array<{ root: Root; container: HTMLDivElement }> = [];

function render(element: React.ReactElement) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  roots.push({ root, container });
  return container;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  while (roots.length > 0) {
    const entry = roots.pop();
    if (!entry) continue;
    act(() => {
      entry.root.unmount();
    });
    entry.container.remove();
  }
  vi.unstubAllGlobals();
});

describe('Open source links', () => {
  it('renders a GitHub repository icon link in LibraryView header', () => {
    const container = render(
      <LibraryView
        books={[]}
        onOpenBook={vi.fn()}
        onAddBook={vi.fn()}
        onNotify={vi.fn()}
      />
    );

    const repoLink = container.querySelector<HTMLAnchorElement>(
      'a[aria-label="Repozytorium na GitHubie"]'
    );
    expect(repoLink).not.toBeNull();
    expect(repoLink?.getAttribute('href')).toBe(GITHUB_REPO_URL);
    expect(repoLink?.getAttribute('target')).toBe('_blank');
    expect(repoLink?.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders repository and issue reporting links in ProfileView', () => {
    const container = render(
      <ProfileView
        settings={DEFAULT_READER_SETTINGS}
        activeBook={null}
        activeView="original"
        isOffline={false}
        onUpdate={vi.fn()}
      >
        {null}
      </ProfileView>
    );

    const section = container.querySelector(
      'section[aria-label="Open source i zgłaszanie błędów"]'
    );
    expect(section).not.toBeNull();

    const links = Array.from(section?.querySelectorAll('a') ?? []);
    expect(links[0]?.textContent).toContain('krychaxp/threadbook');
    const hrefs = links.map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      GITHUB_REPO_URL,
      GITHUB_NEW_ISSUE_URL,
      GITHUB_ISSUES_URL,
    ]);

    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });
});
