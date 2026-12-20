import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const browsersPath = path.join(rootDir, '.playwright-browsers');

// Always use workspace-local Chromium so Playwright runs identically inside and outside sandbox
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;

const DEVICES = {
  desktop: {
    label: 'Desktop (1440x900)',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
  },
  'ipad-portrait': {
    label: 'iPad Air 5 Hochformat (820x1180)',
    viewport: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: false,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  'ipad-portrait-744': {
    label: 'iPad Air 5 Hochformat skaliert (744x1094)',
    viewport: { width: 744, height: 1094 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: false,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  'ipad-landscape': {
    label: 'iPad Air 5 Querformat (1180x820)',
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: false,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  'iphone-portrait': {
    label: 'iPhone 17 Pro Hochformat (402x874)',
    viewport: { width: 402, height: 874 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
  },
  'iphone-landscape': {
    label: 'iPhone 17 Pro Querformat (874x402)',
    viewport: { width: 874, height: 402 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1',
  },
};

const ALL_ROUTES = [
  { slug: 'dashboard', path: '/', label: 'Uebersicht' },
  { slug: 'portfolio', path: '/portfolio', label: 'Positionen' },
  { slug: 'dividends', path: '/dividends', label: 'Dividenden' },
  { slug: 'watchlist', path: '/watchlist', label: 'Watchlist' },
  { slug: 'calculator', path: '/calculator', label: 'Kauf / Verkauf' },
  { slug: 'fair-value', path: '/fair-value', label: 'Fairer Wert' },
  { slug: 'mortgage', path: '/mortgage', label: 'Budget' },
  { slug: 'seasonality', path: '/seasonality', label: 'Saisonalitaet' },
  { slug: 'market-overview', path: '/market-overview', label: 'Marktuebersicht' },
  { slug: 'exchange-rates', path: '/exchange-rates', label: 'Finanz Rechner' },
  { slug: 'stock-detail', path: '/stock/1', label: 'Stock Detail' },
  { slug: 'stock-edit', path: '/dividends/edit/1', label: 'Bearbeiten' },
  { slug: 'settings', path: '/settings', label: 'Einstellungen' },
];

function findDefaultSeedFile() {
  const explicit = path.join(rootDir, 'test-results', 'portfolio-seed.json');
  if (fs.existsSync(explicit)) return explicit;
  const trDir = path.join(rootDir, 'test-results');
  if (fs.existsSync(trDir)) {
    const backups = fs
      .readdirSync(trDir)
      .filter((f) => /^portfolio-backup-.*\.json$/i.test(f))
      .map((f) => ({ file: path.join(trDir, f), mtime: fs.statSync(path.join(trDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (backups.length > 0) return backups[0].file;
  }
  return explicit;
}

function buildLocalStoragePayload(seedData) {
  const payload = {};
  const backupKeyMap = {
    positions: 'portfolio_positions',
    stocks: 'portfolio_stocks',
    fixedDeposits: 'portfolio_fixed_deposits',
    history: 'portfolio_history',
    watchlists: 'portfolio_watchlists',
    mortgageData: 'portfolio_mortgage_data_v2',
    simulatorState: 'portfolio_simulator_state',
    marketOverviewItems: 'portfolio_market_overview_items',
    marketOverviewQuotes: 'portfolio_market_overview_quotes',
    simulations: 'portfolio_simulations',
    orderBook: 'portfolio_order_book',
    yesterdayClosingSnapshot: 'portfolio_yesterday_closing_snapshot',
    closingSnapshotsHistory: 'portfolio_closing_snapshots_history',
    marketPriceAlerts: 'portfolio_market_price_alerts',
  };

  for (const [k, v] of Object.entries(seedData)) {
    if (v === undefined || v === null) continue;
    if (k in backupKeyMap) {
      payload[backupKeyMap[k]] = JSON.stringify(v);
    } else if (k.startsWith('portfolio_') || k === 'sidebar_open') {
      payload[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }
  return payload;
}

function parseArgs(argv) {
  const opts = {
    devices: Object.keys(DEVICES),
    routes: ALL_ROUTES,
    theme: 'dark', // 'dark' | 'light' | 'both'
    screenshots: true,
    fullPage: false,
    url: null,
    port: 4179,
    seedFile: findDefaultSeedFile(),
  };

  for (const raw of argv) {
    if (raw.startsWith('--device=')) {
      const wanted = raw.slice('--device='.length).split(',').map((s) => s.trim()).filter(Boolean);
      const valid = wanted.filter((d) => d in DEVICES);
      if (valid.length === 0) {
        console.error(`Unbekanntes Geraet: ${wanted.join(', ')}. Erlaubt: ${Object.keys(DEVICES).join(', ')}`);
        process.exit(1);
      }
      opts.devices = valid;
    } else if (raw.startsWith('--route=')) {
      const wanted = raw.slice('--route='.length).split(',').map((s) => s.trim()).filter(Boolean);
      opts.routes = wanted.map((w) => {
        const match = ALL_ROUTES.find((r) => r.path === w || r.slug === w);
        if (match) return match;
        const normalizedPath = w.startsWith('/') ? w : `/${w}`;
        return {
          slug: normalizedPath.replace(/^\/+/, '').replace(/[^a-zA-Z0-9-_]+/g, '_') || 'root',
          path: normalizedPath,
          label: normalizedPath,
        };
      });
    } else if (raw.startsWith('--theme=')) {
      opts.theme = raw.slice('--theme='.length).trim();
    } else if (raw === '--no-screenshots') {
      opts.screenshots = false;
    } else if (raw === '--full-page') {
      opts.fullPage = true;
    } else if (raw.startsWith('--url=')) {
      opts.url = raw.slice('--url='.length).trim();
    } else if (raw.startsWith('--port=')) {
      opts.port = Number(raw.slice('--port='.length)) || 4179;
    } else if (raw.startsWith('--seed=')) {
      opts.seedFile = path.resolve(rootDir, raw.slice('--seed='.length).trim());
    }
  }
  return opts;
}

function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server antwortete mit Status ${res.statusCode}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Server unter ${url} nach ${timeoutMs}ms nicht erreichbar`));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

function startViteServer(port) {
  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER: 'none' },
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  return {
    child,
    getStderr: () => stderr,
    stop: () =>
      new Promise((resolve) => {
        if (child.killed || child.exitCode !== null) {
          resolve();
          return;
        }
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 2500);
      }),
  };
}

async function auditPageLayout(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues = [];

    const describeEl = (el) => {
      const tag = el.tagName.toLowerCase();
      const id = el.id ? `#${el.id}` : '';
      const cls =
        typeof el.className === 'string'
          ? el.className
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 3)
              .map((c) => `.${c}`)
              .join('')
          : '';
      const text = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 38);
      return `${tag}${id}${cls}${text ? ` "${text}"` : ''}`;
    };

    const isInsideClosedSidebar = (el) => {
      const aside = el.closest('aside');
      if (!aside) return false;
      const ar = aside.getBoundingClientRect();
      return ar.right <= 2;
    };

    const isInsideHorizontalScroll = (el) => {
      let cur = el.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const cs = getComputedStyle(cur);
        if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth + 2) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };

    const isVisible = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      // Skip sr-only visually hidden helpers
      if (cs.position === 'absolute' && rect.width <= 2 && rect.height <= 2) return false;
      if (isInsideClosedSidebar(el)) return false;
      return true;
    };

    // 1. Page-level horizontal overflow
    const docOverflow = Math.round(document.documentElement.scrollWidth - vw);
    if (docOverflow > 1) {
      issues.push({
        type: 'page-overflow',
        detail: `Seite ist ${docOverflow}px breiter als Viewport (${vw}px)`,
      });
    }

    const mainEl = document.querySelector('main');
    if (mainEl) {
      const mainOverflow = Math.round(mainEl.scrollWidth - mainEl.clientWidth);
      if (mainOverflow > 2) {
        issues.push({
          type: 'main-overflow',
          detail: `<main> hat ${mainOverflow}px horizontalen Ueberlauf (${mainEl.scrollWidth}px > ${mainEl.clientWidth}px)`,
        });
      }
    }

    // 2. Elements sticking outside viewport or clipped by ancestor
    const checkSelector = 'button, a, input, select, textarea, h1, h2, h3, [role="button"], [role="tab"]';
    const interactiveEls = Array.from(document.querySelectorAll(checkSelector)).filter(isVisible);

    const seenOutside = new Set();
    const seenClipped = new Set();

    for (const el of interactiveEls) {
      const rect = el.getBoundingClientRect();
      const inHScroll = isInsideHorizontalScroll(el);

      if (!inHScroll) {
        if (rect.right > vw + 2) {
          const key = `R:${describeEl(el)}`;
          if (!seenOutside.has(key)) {
            seenOutside.add(key);
            issues.push({
              type: 'outside-viewport',
              detail: `${describeEl(el)} ragt ${Math.round(rect.right - vw)}px rechts aus dem Fenster`,
            });
          }
        } else if (rect.left < -2) {
          const key = `L:${describeEl(el)}`;
          if (!seenOutside.has(key)) {
            seenOutside.add(key);
            issues.push({
              type: 'outside-viewport',
              detail: `${describeEl(el)} ragt ${Math.round(-rect.left)}px links aus dem Fenster`,
            });
          }
        }
      }

      // Check own text clipped without ellipsis (skip inputs/textareas which scroll horizontally by design)
      const tagLower = el.tagName.toLowerCase();
      const cs = getComputedStyle(el);
      const isTruncatedIntentionally = cs.textOverflow === 'ellipsis';
      if (
        tagLower !== 'input' &&
        tagLower !== 'textarea' &&
        !isTruncatedIntentionally &&
        (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
        el.scrollWidth > el.clientWidth + 3
      ) {
        const key = `SELF:${describeEl(el)}`;
        if (!seenClipped.has(key)) {
          seenClipped.add(key);
          issues.push({
            type: 'text-clipped',
            detail: `${describeEl(el)} schneidet eigenen Inhalt um ${Math.round(el.scrollWidth - el.clientWidth)}px ab`,
          });
        }
      }

      // Check clipped by an overflow-hidden/clip parent container (not horizontal-scroll)
      if (!inHScroll) {
        let parent = el.parentElement;
        while (parent && parent !== document.body && parent !== mainEl) {
          const pcs = getComputedStyle(parent);
          if (pcs.overflowX === 'hidden' || pcs.overflowX === 'clip') {
            const pr = parent.getBoundingClientRect();
            if (pr.width > 10 && rect.right > pr.right + 3) {
              const key = `PAR:${describeEl(el)}`;
              if (!seenClipped.has(key)) {
                seenClipped.add(key);
                issues.push({
                  type: 'clipped-in-parent',
                  detail: `${describeEl(el)} ragt ${Math.round(rect.right - pr.right)}px ueber Container hinaus`,
                });
              }
              break;
            }
          }
          parent = parent.parentElement;
        }
      }
    }

    // 3. Overlapping sibling controls
    const parentGroups = new Map();
    for (const el of interactiveEls) {
      if (!el.parentElement) continue;
      if (!parentGroups.has(el.parentElement)) parentGroups.set(el.parentElement, []);
      parentGroups.get(el.parentElement).push(el);
    }

    const seenOverlap = new Set();
    for (const group of parentGroups.values()) {
      if (group.length < 2 || group.length > 30) continue;
      for (let i = 0; i < group.length; i++) {
        const r1 = group[i].getBoundingClientRect();
        for (let j = i + 1; j < group.length; j++) {
          const r2 = group[j].getBoundingClientRect();
          const overlapX = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left);
          const overlapY = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
          if (overlapX > 4 && overlapY > 4) {
            const t1 = group[i].tagName.toLowerCase();
            const t2 = group[j].tagName.toLowerCase();
            const c1 = getComputedStyle(group[i]);
            const c2 = getComputedStyle(group[j]);
            // Skip intentional password/clear icon buttons positioned absolutely inside an input wrapper
            const isInputOverlayBtn =
              (t1 === 'input' && t2 === 'button' && c2.position === 'absolute') ||
              (t2 === 'input' && t1 === 'button' && c1.position === 'absolute');
            if (isInputOverlayBtn) continue;
            const key = `${describeEl(group[i])} <-> ${describeEl(group[j])}`;
            if (!seenOverlap.has(key)) {
              seenOverlap.add(key);
              issues.push({
                type: 'overlap',
                detail: `Ueberlappung (${Math.round(overlapX)}x${Math.round(overlapY)}px): ${key}`,
              });
            }
          }
        }
      }
    }

    // 3b. Fixed mobile/iPad hamburger button must never overlap visible logos, headings or buttons inside <main>
    const hamburgerBtn = document.querySelector('.app-hamburger-btn');
    if (hamburgerBtn && isVisible(hamburgerBtn) && mainEl) {
      const hr = hamburgerBtn.getBoundingClientRect();
      const targets = Array.from(
        mainEl.querySelectorAll('button, a, h1, h2, img, .stock-detail-logo-wrap')
      ).filter(isVisible);
      const seenHamb = new Set();
      for (const el of targets) {
        const er = el.getBoundingClientRect();
        const ox = Math.min(hr.right, er.right) - Math.max(hr.left, er.left);
        const oy = Math.min(hr.bottom, er.bottom) - Math.max(hr.top, er.top);
        if (ox > 3 && oy > 3) {
          const key = describeEl(el);
          if (!seenHamb.has(key)) {
            seenHamb.add(key);
            issues.push({
              type: 'hamburger-overlap',
              detail: `Hamburger-Button ueberlappt ${key} (${Math.round(ox)}x${Math.round(oy)}px)`,
            });
          }
        }
      }

      // 3c. Hamburger button and Back button should match size and vertical alignment
      const backBtn = Array.from(mainEl.querySelectorAll('button')).find((b) => {
        if (!isVisible(b)) return false;
        const label = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
        return label.includes('zurück') || label.includes('zurueck');
      });
      if (backBtn) {
        const br = backBtn.getBoundingClientRect();
        const dy = Math.round(br.top - hr.top);
        const dw = Math.round(br.width - hr.width);
        const dh = Math.round(br.height - hr.height);
        if (Math.abs(dy) > 3 || Math.abs(dw) > 2 || Math.abs(dh) > 2) {
          issues.push({
            type: 'hamburger-back-mismatch',
            detail: `Hamburger (${Math.round(hr.width)}x${Math.round(hr.height)} y=${Math.round(hr.top)}) vs Zurueck (${Math.round(br.width)}x${Math.round(br.height)} y=${Math.round(br.top)}) -> dy=${dy}px, dw=${dw}px, dh=${dh}px`,
          });
        }
      }
    }

    // 4. Font size < 12px check (AGENTS.md Rule 4)
    const smallFontSamples = [];
    const seenSmall = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || '').trim();
      if (!txt) continue;
      const el = node.parentElement;
      if (!el || el.closest('svg') || !isVisible(el)) continue;
      const fsPx = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(fsPx) && fsPx < 11.9) {
        const key = `${fsPx.toFixed(1)}:${describeEl(el)}`;
        if (!seenSmall.has(key)) {
          seenSmall.add(key);
          smallFontSamples.push(`${fsPx.toFixed(1)}px ${describeEl(el)}`);
        }
      }
    }
    if (smallFontSamples.length > 0) {
      issues.push({
        type: 'font-too-small',
        count: smallFontSamples.length,
        detail: `${smallFontSamples.length} Text-Elemente < 12px (Beispiele: ${smallFontSamples.slice(0, 4).join(' | ')})`,
      });
    }

    return {
      viewport: { width: vw, height: vh },
      scrollHeight: document.documentElement.scrollHeight,
      issues,
    };
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(browsersPath)) {
    console.error(`Chromium nicht gefunden unter ${browsersPath}. Bitte zuerst 'npm run playwright:install' ausfuehren.`);
    process.exit(1);
  }

  const { chromium } = await import('@playwright/test');

  let serverHandle = null;
  const baseUrl = opts.url || `http://127.0.0.1:${opts.port}`;

  if (!opts.url) {
    serverHandle = startViteServer(opts.port);
    try {
      await waitForHttp(baseUrl);
    } catch (err) {
      console.error('Vite Dev-Server konnte nicht gestartet werden:', err.message);
      const errOut = serverHandle.getStderr();
      if (errOut) console.error(errOut);
      await serverHandle.stop();
      process.exit(1);
    }
  }

  let seedData = null;
  let localStoragePayload = null;
  if (opts.seedFile && fs.existsSync(opts.seedFile)) {
    try {
      seedData = JSON.parse(fs.readFileSync(opts.seedFile, 'utf-8'));
      localStoragePayload = buildLocalStoragePayload(seedData);
      console.log(
        `Nutze Seed-Daten aus ${path.relative(rootDir, opts.seedFile)} (${Object.keys(localStoragePayload).length} Keys)`
      );

      // Resolve real stock id for /stock/1 and /dividends/edit/1 so real data renders on detail/edit views
      const stocksArr = Array.isArray(seedData.stocks) ? seedData.stocks : [];
      const positionsArr = Array.isArray(seedData.positions) ? seedData.positions : [];
      const firstPosStockId = positionsArr.find((p) => p?.stockId && stocksArr.some((s) => s?.id === p.stockId))?.stockId;
      const sampleStockId = firstPosStockId || stocksArr[0]?.id;
      if (sampleStockId) {
        opts.routes = opts.routes.map((r) => {
          if (r.slug === 'stock-detail' && r.path === '/stock/1') {
            return { ...r, path: `/stock/${encodeURIComponent(sampleStockId)}` };
          }
          if (r.slug === 'stock-edit' && r.path === '/dividends/edit/1') {
            return { ...r, path: `/dividends/edit/${encodeURIComponent(sampleStockId)}` };
          }
          return r;
        });
      }
    } catch (err) {
      console.warn(`Seed-Datei konnte nicht gelesen werden: ${err.message}`);
    }
  }

  const outDir = path.join(rootDir, 'test-results', 'layout');
  fs.mkdirSync(outDir, { recursive: true });

  const themes = opts.theme === 'both' ? ['dark', 'light'] : [opts.theme];
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    devices: opts.devices,
    routes: opts.routes.map((r) => r.path),
    themes,
    results: [],
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });

    const baseOrigin = new URL(baseUrl).origin;

    for (const theme of themes) {
      for (const deviceKey of opts.devices) {
        const device = DEVICES[deviceKey];
        const context = await browser.newContext({
          viewport: device.viewport,
          deviceScaleFactor: device.deviceScaleFactor,
          hasTouch: device.hasTouch,
          isMobile: device.isMobile,
          userAgent: device.userAgent,
          colorScheme: theme,
        });

        // Fast, offline-safe API & external asset interception
        await context.route('**/*', (route) => {
          const reqUrl = route.request().url();
          if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
            return route.continue();
          }
          let parsed;
          try {
            parsed = new URL(reqUrl);
          } catch {
            return route.abort();
          }
          if (parsed.origin !== baseOrigin) {
            return route.abort();
          }
          if (parsed.pathname.startsWith('/api/')) {
            if (parsed.pathname.startsWith('/api/yahoo-quote')) {
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ quoteResponse: { result: [], error: null } }),
              });
            }
            if (parsed.pathname.startsWith('/api/earnings-dates')) {
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ earnings: {} }),
              });
            }
            if (parsed.pathname.startsWith('/api/yahoo-dividends')) {
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ dividends: [] }),
              });
            }
            if (parsed.pathname.startsWith('/api/frankfurter')) {
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ amount: 1, base: 'CHF', rates: { USD: 1.12, EUR: 1.06, GBP: 0.88 } }),
              });
            }
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ chart: { result: [], error: null } }),
            });
          }
          return route.continue();
        });

        const page = await context.newPage();

        if (localStoragePayload && Object.keys(localStoragePayload).length > 0) {
          await page.addInitScript((entries) => {
            for (const [k, v] of Object.entries(entries)) {
              localStorage.setItem(k, v);
            }
          }, localStoragePayload);
        }

        const deviceDir = path.join(outDir, themes.length > 1 ? `${deviceKey}-${theme}` : deviceKey);
        if (opts.screenshots) fs.mkdirSync(deviceDir, { recursive: true });

        console.log(`Pruefe ${device.label} (${theme})...`);

        for (let idx = 0; idx < opts.routes.length; idx++) {
          const r = opts.routes[idx];
          const runtimeErrors = [];
          const onError = (err) => runtimeErrors.push(err.message);
          page.on('pageerror', onError);

          const targetUrl = `${baseUrl}/#${r.path}`;
          if (idx === 0) {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForSelector('main', { timeout: 60000 });
          } else {
            const prevHeading = await page.evaluate(() => document.querySelector('main h1')?.textContent?.trim() || '');
            await page.evaluate((hashPath) => {
              window.location.hash = `#${hashPath}`;
            }, r.path);
            await page
              .waitForFunction(
                (oldH1) => {
                  const cur = document.querySelector('main h1')?.textContent?.trim() || '';
                  return cur !== '' && cur !== oldH1;
                },
                prevHeading,
                { timeout: 3000 }
              )
              .catch(() => {});
          }

          // Apply theme if light mode requested
          if (theme === 'light') {
            await page.evaluate(() => {
              document.documentElement.classList.remove('dark');
            });
          } else {
            await page.evaluate(() => {
              document.documentElement.classList.add('dark');
            });
          }

          // Let React effects & charts settle briefly
          await page.waitForTimeout(550);

          const audit = await auditPageLayout(page);
          for (const msg of runtimeErrors) {
            audit.issues.unshift({ type: 'runtime-error', detail: msg });
          }

          let screenshotPath = null;
          if (opts.screenshots) {
            screenshotPath = path.join(deviceDir, `${r.slug}.png`);
            await page.screenshot({ path: screenshotPath, fullPage: opts.fullPage });
          }

          page.off('pageerror', onError);

          report.results.push({
            device: deviceKey,
            deviceLabel: device.label,
            theme,
            route: r.path,
            slug: r.slug,
            label: r.label,
            issueCount: audit.issues.length,
            issues: audit.issues,
            screenshot: screenshotPath ? path.relative(rootDir, screenshotPath).replace(/\\/g, '/') : null,
          });
        }

        await context.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    if (serverHandle) await serverHandle.stop();
  }

  const reportPath = path.join(outDir, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');

  // Compact, token-efficient terminal summary
  let totalIssues = 0;
  let pagesWithIssues = 0;
  const byType = {};

  console.log('\n=== PLAYWRIGHT LAYOUT-AUDIT ===');
  for (const res of report.results) {
    if (res.issueCount > 0) {
      pagesWithIssues++;
      totalIssues += res.issueCount;
      console.log(`\n[${res.device} | ${res.theme}] ${res.route} (${res.label}) -> ${res.issueCount} Fund(e)`);
      for (const iss of res.issues) {
        byType[iss.type] = (byType[iss.type] || 0) + 1;
        console.log(`  - [${iss.type}] ${iss.detail}`);
      }
    }
  }

  console.log('\n--- ZUSAMMENFASSUNG ---');
  console.log(`Gepruefte Ansichten: ${report.results.length} | Mit Auffaelligkeiten: ${pagesWithIssues} | Gesamt-Funde: ${totalIssues}`);
  if (Object.keys(byType).length > 0) {
    console.log(
      'Nach Kategorie: ' +
        Object.entries(byType)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')
    );
  }
  console.log(`Report: ${path.relative(rootDir, reportPath).replace(/\\/g, '/')}`);
  if (opts.screenshots) {
    console.log(`Screenshots: ${path.relative(rootDir, outDir).replace(/\\/g, '/')}/<geraet>/<seite>.png`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
