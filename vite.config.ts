import { createHash } from 'node:crypto';
import { cp, readdir, rm, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { CELL_COUNT } from './src/imposition.ts';
import { parseTextPlusIconSettings, textPlusIconSettingsSource } from './src/textPlusIconSchema.ts';

const ICON_SETTINGS_FILE = fileURLToPath(new URL('./src/textPlusIconSettings.ts', import.meta.url));

/** Dev server only: lets the icon editor (/icon-editor) save its settings into the project. */
function iconEditorSave(): Plugin {
  return {
    name: 'icon-editor-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__icon-editor/save', (request, response) => {
        if (request.method !== 'POST') {
          response.statusCode = 405;
          return response.end('POST only');
        }
        let body = '';
        request.on('data', chunk => {
          body += chunk;
          if (body.length > 10_000) request.destroy();
        });
        request.on('end', async () => {
          try {
            await writeFile(ICON_SETTINGS_FILE, textPlusIconSettingsSource(parseTextPlusIconSettings(JSON.parse(body))));
            response.end('saved');
          } catch (error) {
            response.statusCode = 400;
            response.end(error instanceof Error ? error.message : 'bad settings');
          }
        });
      });
    },
  };
}

const SAMPLES_FOLDER = new URL('./public/samples/', import.meta.url);

/** Dev server only: “Save as samples” replaces the sample book in public/samples. The book it replaces is kept in samples-previous. */
function samplesSave(): Plugin {
  return {
    name: 'samples-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__samples/save', async (request, response) => {
        // Other websites can post forms to localhost too.
        if (request.method !== 'POST' || request.headers.origin !== `http://${request.headers.host}`) {
          response.statusCode = 403;
          return response.end('POST from this app only');
        }
        try {
          const form = await new Response(Readable.toWeb(request) as ReadableStream, { headers: { 'content-type': request.headers['content-type'] ?? '' } }).formData();
          const pages = JSON.parse(String(form.get('pages')));
          if (!Array.isArray(pages) || pages.length !== CELL_COUNT) throw new Error(`Expected ${CELL_COUNT} pages`);
          // Named after their contents, so a new picture never takes the name of one the browser has cached.
          const pictures = new Map<string, Buffer>();
          for (const [index, page] of pages.entries()) {
            if (!page.image) continue;
            const bytes = Buffer.from(await (form.get(`picture-${index}`) as File).arrayBuffer());
            page.image.file = `${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.webp`;
            pictures.set(page.image.file, bytes);
          }
          // Everything is read and checked by now. The old book is only cleared away once the new one is in place.
          await cp(SAMPLES_FOLDER, new URL(`./samples-previous/${new Date().toISOString().replaceAll(':', '-')}/`, import.meta.url), { recursive: true });
          for (const [file, bytes] of pictures) await writeFile(new URL(file, SAMPLES_FOLDER), bytes);
          await writeFile(new URL('pages.json', SAMPLES_FOLDER), `${JSON.stringify(pages, null, 2)}\n`);
          for (const file of await readdir(SAMPLES_FOLDER)) {
            if (file !== 'pages.json' && !file.startsWith('.') && !pictures.has(file)) await rm(new URL(file, SAMPLES_FOLDER));
          }
          response.end('saved');
        } catch (error) {
          response.statusCode = 400;
          response.end(error instanceof Error ? error.message : 'bad samples');
        }
      });
    },
  };
}

export default defineConfig({ plugins: [react(), iconEditorSave(), samplesSave()] });
