import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatSelectionListHarness } from '@angular/material/list/testing';
import { App } from './app';

// Written out here on purpose: importing them from the app would let a wrong label pass.
const LABELS = [
  'Worst day by total alert time',
  'Day with the longest single alert',
  'Longest alert-free streak',
  'Longest alert-free period',
  'Longest streak with alerts',
  'Days of the week by alert probability',
  'Days of the week by average total alert time',
  'Average alert duration by year',
  'Compare a date with yearly averages',
  'Statistics for a date',
];

const tab = (page: HTMLElement, label: string) => tabs(page).find((option) => text(option) === label)!;

// Every piece of text the app shows, in document order.
function texts(element: Element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const found: string[] = [];
  while (walker.nextNode()) {
    const value = walker.currentNode.textContent?.trim();
    if (value) found.push(value);
  }
  return found;
}

async function render() {
  const fixture = TestBed.createComponent(App);
  // The history must have arrived, or `whenStable()` waits for ever. Its only record is later
  // than any run of the test, so there is no complete day and no tab has an answer to show.
  TestBed.inject(HttpTestingController)
    .expectOne('/api/air-alert/history')
    .flush({ items: [{ state: 1, causes: [], created_at: '2100-02-05 10:00:00' }] });
  await fixture.whenStable();
  return { fixture, page: fixture.nativeElement as HTMLElement };
}

const tabs = (page: HTMLElement) => Array.from(page.querySelectorAll<HTMLElement>('[role="option"]'));
const text = (element: Element | null) => element?.textContent?.trim();
const selected = (page: HTMLElement) =>
  tabs(page)
    .filter((tab) => tab.getAttribute('aria-selected') === 'true')
    .map(text);
const heading = (page: HTMLElement) => text(page.querySelector('main h1'));

describe('App', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  it('US-001-AC1: shows exactly 10 tabs with the labels of the story, in order', async () => {
    const { page } = await render();

    expect(tabs(page).map(text)).toEqual(LABELS);
  });

  it('US-001-AC2: opens with tab 1 as the only selected tab and as the heading of the result area', async () => {
    const { page } = await render();

    expect(selected(page)).toEqual(['Worst day by total alert time']);
    expect(heading(page)).toBe('Worst day by total alert time');
  });

  it.each(LABELS)('US-001-AC3: after a click on "%s" it is the only selected tab and the heading', async (label) => {
    const { fixture, page } = await render();
    // Select another tab first, so that the click on this one has something to change.
    const other = LABELS.find((candidate) => candidate !== label)!;
    tab(page, other).click();
    await fixture.whenStable();
    expect(selected(page)).toEqual([other]);

    tab(page, label).click();
    await fixture.whenStable();

    expect(selected(page)).toEqual([label]);
    expect(heading(page)).toBe(label);
  });

  it('US-001-AC4: has only the list and then the result area, and keeps all tabs after every click', async () => {
    const { fixture, page } = await render();

    expect(page.children).toHaveLength(2);
    const [list, result] = Array.from(page.children);
    expect(texts(list)).toEqual(LABELS);
    expect(tabs(page).every((option) => list.contains(option))).toBe(true);
    expect(result.tagName).toBe('MAIN');
    expect(texts(result)).toEqual([LABELS[0]]);
    expect(texts(page)).toEqual([...LABELS, LABELS[0]]);

    for (const label of LABELS) {
      tab(page, label).click();
      await fixture.whenStable();

      expect(tabs(page).map(text)).toEqual(LABELS);
      expect(texts(page)).toEqual([...LABELS, label]);
    }
  });

  it('US-001-AC5: renders the list and each of its 10 tabs with Angular Material components', async () => {
    const { fixture, page } = await render();
    const loader = TestbedHarnessEnvironment.loader(fixture);

    const lists = await loader.getAllHarnesses(MatSelectionListHarness);
    expect(lists).toHaveLength(1);
    const items = await lists[0].getItems();
    expect(await Promise.all(items.map((item) => item.getFullText()))).toEqual(LABELS);
    // No tab exists besides the Material ones.
    expect(tabs(page)).toHaveLength(items.length);
    for (const element of tabs(page)) {
      expect(element.tagName).toBe('MAT-LIST-OPTION');
    }
  });

  // Review O1: the background alone has too little contrast. jsdom cannot measure contrast,
  // so this checks only that a second cue exists and follows the selection.
  it('US-001-AC3: marks only the selected tab with a bar, besides its background', async () => {
    const { fixture, page } = await render();
    const styles = () => tabs(page).map((option) => ({ option, style: getComputedStyle(option) }));
    const marked = () =>
      styles()
        .filter(({ style }) => style.borderLeftStyle === 'solid')
        .map(({ option }) => text(option));
    // Where the label starts. The same for every tab, so no label moves with the selection.
    const indents = () =>
      new Set(styles().map(({ style }) => parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)));
    expect(marked()).toEqual([LABELS[0]]);
    expect(indents().size).toBe(1);

    tab(page, LABELS[1]).click();
    await fixture.whenStable();

    expect(marked()).toEqual([LABELS[1]]);
    expect(indents().size).toBe(1);
  });
});
