import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  ADMIN_PASSWORD,
  API_BASE,
  ADMIN_USERNAME,
  EXECUTIVE_PASSWORD,
  EXECUTIVE_USERNAME,
  INSPECTOR_PASSWORD,
  INSPECTOR_USERNAME,
  STACK_INFO_PATH,
  type StackInfo,
} from './stack.js';

// T073 — mandatory DESIGN.md §11 gate against the live stack: every route
// at 1440×900 / 1280×800 / 390×844 / 360×740 with zero horizontal overflow,
// one-row desktop nav at 1280, >=44px mobile targets with dock clearance,
// >=52px «فحصي» segmented buttons, the emblem light-zone + zero-shift
// fallback, Cairo with letter-spacing 0, .bidi-ltr isolation, the offline
// capture -> banner -> foreground sync flow, Dexie wipe on logout, and
// floor-plan markers anchored inside the zoom/pan layer. Screenshots are
// real 390×844 viewport shots (never full-page strips).

const SHOTS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'phase10-shots',
);

let stackInfo: StackInfo;

test.beforeAll(async () => {
  stackInfo = JSON.parse(await fs.readFile(STACK_INFO_PATH, 'utf8')) as StackInfo;
});

async function loginAs(page: Page, username: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#identifier', username);
  await page.fill('#password', password);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.locator('main').waitFor({ state: 'visible' });
}

async function overflowAmount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const bodyWidth = document.body?.scrollWidth ?? 0;
    return Math.max(doc.scrollWidth, bodyWidth) - doc.clientWidth;
  });
}

async function offlineTableCounts(
  page: Page,
): Promise<{ assignedPointsCache: number; offlineInspectionQueue: number; offlinePhotoBlobs: number }> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('mnu-low-current-offline');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const countOf = (store: string): Promise<number> =>
      new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(store)) {
          resolve(0);
          return;
        }
        const request = db.transaction(store, 'readonly').objectStore(store).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const counts = {
      assignedPointsCache: await countOf('assignedPointsCache'),
      offlineInspectionQueue: await countOf('offlineInspectionQueue'),
      offlinePhotoBlobs: await countOf('offlinePhotoBlobs'),
    };
    db.close();
    return counts;
  });
}

async function settle(page: Page): Promise<void> {
  await page.locator('main').waitFor({ state: 'visible' });
  await page.waitForTimeout(600);
}

async function shoot(page: Page, name: string): Promise<void> {
  await fs.mkdir(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`) });
}

const MAIN_ROUTES = [
  '/',
  '/buildings',
  '/systems',
  '/equipment',
  '/handover',
  '/obstacles',
  '/readiness',
  '/maps',
  '/reports',
  '/vendors',
  '/more',
] as const;

test.describe('route matrix, shell rules and brand (admin)', () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }, testInfo) => {
    context = await browser.newContext({
      viewport: testInfo.project.use.viewport,
      hasTouch: testInfo.project.use.hasTouch,
    });
    page = await context.newPage();
    await loginAs(page, ADMIN_USERNAME, ADMIN_PASSWORD);
  });

  test.afterAll(async () => {
    await context.close();
  });

  for (const route of MAIN_ROUTES) {
    test(`no horizontal overflow on ${route}`, async ({}, testInfo) => {
      await page.goto(route);
      await settle(page);
      expect(await overflowAmount(page), `overflow on ${route}`).toBeLessThanOrEqual(0);
      if (testInfo.project.name === 'mobile-390') {
        await shoot(page, route === '/' ? 'dashboard' : route.slice(1));
      }
    });
  }

  test('no horizontal overflow on a space detail page', async ({}, testInfo) => {
    await page.goto(`/buildings/spaces/${stackInfo.spaceId}`);
    await settle(page);
    expect(await overflowAmount(page)).toBeLessThanOrEqual(0);
    if (testInfo.project.name === 'mobile-390') {
      await shoot(page, 'space-detail');
    }
  });

  test('desktop 1280: header nav stays on a single row', async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-1280', '1280px gate only');
    await page.goto('/');
    await settle(page);
    const tops = await page
      .locator('nav[aria-label="التنقل الرئيسي"] a')
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      );
    expect(tops.length).toBeGreaterThanOrEqual(9);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
    const headerHeight = await page
      .locator('.shell-desktop-only .glass-nav')
      .evaluate((header) => header.getBoundingClientRect().height);
    expect(headerHeight).toBeLessThanOrEqual(84);
  });

  // R2-001 regression gate: at both desktop widths, for each of the three
  // roles, every nav link must be fully inside the nav box with no horizontal
  // scroll. This is what the audit measured as broken (links clipped to 0px).
  test('R2-001: every role sees all nine nav links fully inside a non-scrolling nav', async (
    { browser },
    testInfo,
  ) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'desktop widths only');
    const roles = [
      { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
      { username: INSPECTOR_USERNAME, password: INSPECTOR_PASSWORD },
      { username: EXECUTIVE_USERNAME, password: EXECUTIVE_PASSWORD },
    ];
    for (const role of roles) {
      const roleContext = await browser.newContext({
        viewport: testInfo.project.use.viewport,
      });
      const rolePage = await roleContext.newPage();
      try {
        await loginAs(rolePage, role.username, role.password);
        await rolePage.goto('/');
        await settle(rolePage);
        const metrics = await rolePage
          .locator('nav[aria-label="التنقل الرئيسي"]')
          .evaluate((nav) => {
            const navRect = nav.getBoundingClientRect();
            return {
              scrollWidth: nav.scrollWidth,
              clientWidth: nav.clientWidth,
              left: navRect.left,
              right: navRect.right,
              links: Array.from(nav.querySelectorAll('a')).map((link) => {
                const rect = link.getBoundingClientRect();
                return { left: rect.left, right: rect.right, width: rect.width };
              }),
            };
          });
        const label = `${role.username} @ ${testInfo.project.name}`;
        expect(metrics.scrollWidth, label).toBeLessThanOrEqual(metrics.clientWidth);
        expect(metrics.links.length, label).toBeGreaterThanOrEqual(9);
        for (const link of metrics.links) {
          expect(link.width, label).toBeGreaterThan(0);
          expect(link.left, label).toBeGreaterThanOrEqual(metrics.left - 0.5);
          expect(link.right, label).toBeLessThanOrEqual(metrics.right + 0.5);
        }
        expect(await overflowAmount(rolePage), label).toBeLessThanOrEqual(0);
        const headerHeight = await rolePage
          .locator('.shell-desktop-only .glass-nav')
          .evaluate((header) => header.getBoundingClientRect().height);
        expect(headerHeight, label).toBeLessThanOrEqual(80.5);
      } finally {
        await roleContext.close();
      }
    }
  });

  // R2-002 regression gate: the dashboard matrix cell URL must land on the
  // points tab with both scope filters applied.
  test('R2-002: handover URL scope parameters open the filtered points tab', async ({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('desktop'), 'desktop widths only');
    const scope = await page.evaluate(async (apiBase) => {
      const token = localStorage.getItem('mnu-auth-token');
      const headers = { Authorization: `Bearer ${token}` };
      const [buildingsResponse, systemsResponse] = await Promise.all([
        fetch(`${apiBase}/api/buildings`, { headers }),
        fetch(`${apiBase}/api/systems`, { headers }),
      ]);
      const buildings = (await buildingsResponse.json()) as { buildings: { id: string }[] };
      const systems = (await systemsResponse.json()) as { systems: { id: string }[] };
      return { buildingId: buildings.buildings[0]!.id, systemId: systems.systems[0]!.id };
    }, API_BASE);
    await page.goto(
      `/handover?buildingId=${encodeURIComponent(scope.buildingId)}&systemId=${encodeURIComponent(scope.systemId)}`,
    );
    await settle(page);
    await expect(page.getByRole('tab', { name: 'نقاط الاستلام' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('select[aria-label="تصفية بالمبنى"]')).toHaveValue(
      scope.buildingId,
    );
    await expect(page.locator('select[aria-label="تصفية بالنظام"]')).toHaveValue(
      scope.systemId,
    );
  });

  test('mobile: dock targets >= 44px and content clears the dock', async ({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'mobile gate only');
    await page.goto('/');
    await settle(page);
    const dock = page.locator('nav[aria-label="التنقل السفلي"]');
    await expect(dock).toBeVisible();
    const sizes = await dock.locator('button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    );
    expect(sizes.length).toBeGreaterThanOrEqual(5);
    for (const size of sizes) {
      expect(size.width).toBeGreaterThanOrEqual(43.9);
      expect(size.height).toBeGreaterThanOrEqual(43.9);
    }
    const mainPaddingBottom = await page
      .locator('main.app-main')
      .evaluate((main) => Number.parseFloat(getComputedStyle(main).paddingBottom));
    expect(mainPaddingBottom).toBeGreaterThanOrEqual(80);
  });

  test('brand lockup, Cairo typography and bidi isolation', async () => {
    await page.goto('/');
    await settle(page);
    const emblem = page.locator('img[src="/mnu-emblem.png"]:visible').first();
    await expect(emblem).toBeVisible();
    const naturalWidth = await emblem.evaluate(
      (img) => (img as HTMLImageElement).naturalWidth,
    );
    expect(naturalWidth).toBeGreaterThan(0);
    const zoneBackground = await emblem.evaluate(
      (img) => getComputedStyle(img.parentElement as HTMLElement).backgroundColor,
    );
    expect(zoneBackground).toBe('rgb(244, 247, 250)');
    const bodyStyle = await page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return { fontFamily: style.fontFamily, letterSpacing: style.letterSpacing };
    });
    expect(bodyStyle.fontFamily).toContain('Cairo');
    // theme.css sets letter-spacing: 0 on <html>; Chromium serializes a zero
    // value as 'normal', other engines as '0px' — both are zero tracking.
    expect(['0px', 'normal']).toContain(bodyStyle.letterSpacing);

    await page.goto('/buildings');
    await settle(page);
    const bidi = page.locator('.bidi-ltr').first();
    await expect(bidi).toBeVisible();
    const bidiStyle = await bidi.evaluate((element) => {
      const style = getComputedStyle(element);
      return { direction: style.direction, unicodeBidi: style.unicodeBidi };
    });
    expect(bidiStyle.direction).toBe('ltr');
    expect(bidiStyle.unicodeBidi).toBe('isolate');
  });

  test('emblem failure falls back to an identical-size slot (zero shift)', async () => {
    const headerHeight = async (blockEmblem: boolean): Promise<number> => {
      const fallbackPage = await context.newPage();
      if (blockEmblem) {
        await fallbackPage.route('**/mnu-emblem.png', (route) => route.abort());
      }
      // Same context = stored session, so no extra login is spent.
      await fallbackPage.goto('/');
      await settle(fallbackPage);
      const height = await fallbackPage
        .locator('header:visible')
        .first()
        .evaluate((header) => header.getBoundingClientRect().height);
      await fallbackPage.close();
      return height;
    };
    const withEmblem = await headerHeight(false);
    const withoutEmblem = await headerHeight(true);
    expect(Math.abs(withoutEmblem - withEmblem)).toBeLessThanOrEqual(1);
  });

  test('floor-plan marker stays anchored inside the zoom/pan layer', async () => {
    await page.goto('/maps');
    const surface = page.getByTestId('plan-surface');
    await expect(surface).toBeVisible({ timeout: 30_000 });
    const marker = page.getByTestId('plan-marker').first();
    await expect(marker).toBeVisible();
    const centerRatio = async () => {
      const surfaceBox = await surface.boundingBox();
      const markerBox = await marker.boundingBox();
      if (surfaceBox == null || markerBox == null) throw new Error('viewer not laid out');
      return {
        x: (markerBox.x + markerBox.width / 2 - surfaceBox.x) / surfaceBox.width,
        y: (markerBox.y + markerBox.height / 2 - surfaceBox.y) / surfaceBox.height,
      };
    };
    const before = await centerRatio();
    expect(before.x).toBeCloseTo(0.5, 1);
    expect(before.y).toBeCloseTo(0.5, 1);
    await surface.dblclick({ position: { x: 30, y: 30 } });
    await page.waitForTimeout(800);
    const after = await centerRatio();
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.03);
    expect(Math.abs(after.y - before.y)).toBeLessThan(0.03);
  });
});

test.describe('login page (anonymous)', () => {
  test('inputs render at >= 16px with no overflow', async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: testInfo.project.use.viewport });
    const page = await context.newPage();
    await page.goto('/login');
    await page.locator('#identifier').waitFor({ state: 'visible' });
    const fontSize = await page
      .locator('#identifier')
      .evaluate((input) => Number.parseFloat(getComputedStyle(input).fontSize));
    if (testInfo.project.name.startsWith('mobile')) {
      expect(fontSize).toBeGreaterThanOrEqual(16);
    } else {
      expect(fontSize).toBeGreaterThanOrEqual(15);
    }
    expect(await overflowAmount(page)).toBeLessThanOrEqual(0);
    if (testInfo.project.name === 'mobile-390') {
      await shoot(page, 'login');
    }
    await context.close();
  });
});

test.describe('«فحصي» offline capture, sync and logout wipe (inspector)', () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }, testInfo) => {
    context = await browser.newContext({
      viewport: testInfo.project.use.viewport,
      hasTouch: testInfo.project.use.hasTouch,
    });
    page = await context.newPage();
    await loginAs(page, INSPECTOR_USERNAME, INSPECTOR_PASSWORD);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('segmented result buttons are >= 52px on mobile', async ({}, testInfo) => {
    test.skip(!testInfo.project.name.startsWith('mobile'), 'mobile gate only');
    await page.goto('/handover');
    await settle(page);
    const firstRadio = page.getByRole('radio', { name: 'ناجح', exact: true }).first();
    await expect(firstRadio).toBeVisible({ timeout: 30_000 });
    const box = await firstRadio.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(51.9);
    if (testInfo.project.name === 'mobile-390') {
      await shoot(page, 'handover-inspect');
    }
  });

  test('offline capture queues with banner + count, reconnect syncs to passed', async () => {
    await page.goto('/handover');
    await settle(page);
    const card = page.locator('article.card', { hasText: 'لم يُفحص بعد' }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    const pointCode = (await card.locator('.bidi-ltr').first().innerText()).trim();

    await context.setOffline(true);
    await expect(page.getByText('وضع عدم الاتصال')).toBeVisible();
    await card.getByRole('radio', { name: 'ناجح', exact: true }).click();
    await card.getByRole('button', { name: 'حفظ الفحص' }).click();
    await expect(card.getByText('بانتظار المزامنة')).toBeVisible();
    await expect(page.getByText('1 بانتظار المزامنة')).toBeVisible();
    await expect(page.getByText('افتح التطبيق لإتمام المزامنة')).toBeVisible();

    await context.setOffline(false);
    await expect(card.getByText('بانتظار المزامنة')).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('بانتظار المزامنة', { exact: false })).toBeHidden({
      timeout: 30_000,
    });

    // The server agrees: the point is now passed (verified out-of-band with
    // the page's own stored token — no extra login against the throttle).
    const points = await page.evaluate(async (apiBase) => {
      const token = localStorage.getItem('mnu-auth-token');
      const response = await fetch(`${apiBase}/api/handover-points?mine=true`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await response.json()) as { points: { code: string; status: string }[] };
      return body.points;
    }, API_BASE);
    expect(points.find((point) => point.code === pointCode)?.status).toBe('passed');
  });

  test('logout wipes the offline database and the stored token', async ({}, testInfo) => {
    await page.goto('/handover');
    await settle(page);
    const countsBefore = await offlineTableCounts(page);
    expect(countsBefore.assignedPointsCache).toBeGreaterThan(0);

    if (testInfo.project.name.startsWith('mobile')) {
      await page.goto('/more');
      await settle(page);
      await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
    } else {
      await page.getByRole('button', { name: 'تسجيل الخروج' }).first().click();
    }
    await page.waitForURL((url) => url.pathname.startsWith('/login'), { timeout: 30_000 });
    // The wipe contract is about DATA: the app deletes the database and
    // reopens an empty one for the next session, so table counts — not the
    // database name — are what must be zero for the next device user.
    const token = await page.evaluate(() => localStorage.getItem('mnu-auth-token'));
    expect(token).toBeNull();
    const countsAfter = await offlineTableCounts(page);
    expect(countsAfter).toEqual({
      assignedPointsCache: 0,
      offlineInspectionQueue: 0,
      offlinePhotoBlobs: 0,
    });
  });
});
