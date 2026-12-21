// Run separately from the unit suite, after building the revision under test.
// PF_DIST=dist npx vitest run tests/diagnostics/indexed-colors.test.ts
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { env, stdout } from 'node:process';
import { test } from 'vitest';
import { existsSync } from 'node:fs';
import { URL } from 'node:url';
import { chromium } from 'playwright';

const frameCount = 2400;

// Generate the entire file before starting the timer. Stream the JSON to keep
// the fixture generator from retaining 39 million numbers during import.
async function generateProject(count: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const palette = Array.from(
    { length: 32 },
    (_, i) => '#' + ((i + 1) * 498271).toString(16).padStart(6, '0')
  );
  const layer = {
    id: 'blocks',
    name: 'Blocks',
    type: 'image',
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: 'normal',
    parentId: null,
    continuous: false,
    data: {},
  };
  const project = {
    version: '4.3.0',
    name: 'Generated blocks',
    width: 128,
    height: 128,
    palette,
    paletteEntries: palette.map((color, i) => ({ id: 'c' + i, color })),
    layers: [layer],
    animation: { fps: 8, currentFrameIndex: 0 },
    tags: [],
  };
  const stream = new CompressionStream('deflate');
  const result = new Response(stream.readable).blob();
  const writer = stream.writable.getWriter();
  const encoder = new TextEncoder();
  const write = (text: string) => writer.write(encoder.encode(text));
  await write(JSON.stringify(project).slice(0, -1) + ',"frames":[');
  function drawFrame(frame: number) {
    // Alternating halves of the palette guarantee every pixel changes.
    // The first three blocks encode the frame number in base 16.
    const indices = new Uint8Array(128 * 128);
    for (let block = 0; block < 256; block++) {
      const digit = block < 3 ? (frame >> (4 * block)) & 15 : (frame * 7 + block * 13) & 15;
      const color = (frame % 2) * 16 + digit;
      const x = (block % 16) * 8;
      const y = Math.floor(block / 16) * 8;
      ctx.fillStyle = palette[color];
      ctx.fillRect(x, y, 8, 8);
      for (let row = y; row < y + 8; row++)
        indices.fill(color + 1, row * 128 + x, row * 128 + x + 8);
    }
    const png = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (c) => c.charCodeAt(0));
    return {
      id: 'cel' + frame,
      layerId: layer.id,
      opacity: 100,
      indexData: Array.from(indices),
      data: png,
    };
  }

  for (let frame = 0; frame < count; frame++) {
    const cel = drawFrame(frame);
    if (frame) await write(',');
    await write(JSON.stringify({ id: 'frame' + frame, duration: 125, cels: [cel] }));
  }
  await write(']}');
  await writer.close();
  return new File([await result], 'generated.pf');
}

async function measureImport(file: File) {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  const loaded = new Promise<number>((resolveLoad) =>
    window.addEventListener('project-loaded', () => resolveLoad(performance.now()), {
      once: true,
    })
  );
  const tasks: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
  observer.observe({ type: 'longtask' });
  const start = performance.now();
  window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }));
  const end = await loaded;
  await new Promise((done) =>
    window.requestAnimationFrame(() => window.requestAnimationFrame(done))
  );
  tasks.push(...observer.takeRecords());
  observer.disconnect();
  return {
    loadMs: Math.round(end - start),
    longTasksMs: tasks
      .filter((t) => t.startTime >= start && t.startTime < end)
      .map((t) => Math.round(t.duration)),
  };
}

test.runIf(env.PF_DIST)(
  'loads 2,400 fully changing indexed frames in the production editor',
  { timeout: 120000 },
  async (t) => {
    const root = resolve(env.PF_DIST || 'dist');
    const browser = await chromium.launch();
    t.onTestFinished(() => browser.close());
    const page = await browser.newPage({ serviceWorkers: 'block' });
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/') url.pathname = '/index.html';
      const path = resolve(root, '.' + url.pathname);
      if (url.origin !== 'https://pf.test') return route.abort();
      if (!path.startsWith(root + sep) || !existsSync(path)) return route.abort();
      return route.fulfill({ path });
    });
    await page.goto('https://pf.test/');
    await page.waitForFunction(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([], 'probe.pf'));
      const event = new DragEvent('dragover', { dataTransfer: transfer, cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    const file = await page.evaluateHandle(generateProject, frameCount);
    const metrics = await page.evaluate(measureImport, file);
    const headers = page.locator('.frame-cell');
    await headers.nth(frameCount - 1).waitFor({ state: 'attached' });
    assert.equal(await headers.count(), frameCount);
    stdout.write(JSON.stringify(metrics) + '\n');
  }
);
