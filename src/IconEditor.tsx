// Dev-only page (/icon-editor) for tuning the "add text" icon and saving it into the project.
import { useState } from 'react';
import { Plus, Type } from 'lucide-react';
import { TextPlusIcon } from './TextPlusIcon.tsx';
import { TEXT_PLUS_ICON_FIELDS, type TextPlusIconSettings } from './textPlusIconSchema.ts';
import { TEXT_PLUS_ICON } from './textPlusIconSettings.ts';
import './IconEditor.css';

const PREVIEW_SIZES = [16, 20, 24, 32, 48];

export function IconEditor() {
  const [settings, setSettings] = useState<TextPlusIconSettings>(TEXT_PLUS_ICON);
  const [status, setStatus] = useState('');
  const isSaved = Object.entries(settings).every(([key, value]) => TEXT_PLUS_ICON[key as keyof TextPlusIconSettings] === value);

  async function save() {
    setStatus('Saving…');
    try {
      const response = await fetch('/__icon-editor/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
      setStatus(response.ok ? 'Saved to src/textPlusIconSettings.ts' : `Couldn't save: ${await response.text()}`);
    } catch {
      setStatus("Couldn't save: is the dev server running?");
    }
  }

  return (
    <main className="icon-editor">
      <header>
        <h1>Add text icon</h1>
        <p>Drawn on Lucide's 24 × 24 grid. Saving writes <code>src/textPlusIconSettings.ts</code>, and the app picks it up straight away.</p>
      </header>

      <section className="icon-editor-stage" aria-label="Large preview">
        <TextPlusIcon size={288} settings={settings} />
      </section>

      <section className="icon-editor-sizes" aria-label="Sizes">
        {PREVIEW_SIZES.map(size => (
          <figure key={size}>
            <TextPlusIcon size={size} settings={settings} />
            <figcaption>{size}px</figcaption>
          </figure>
        ))}
        <figure>
          {/* As it sits in the editor bar, next to the icons it joins. */}
          <span className="icon-editor-context">
            <span className="button button-icon"><Plus size={16} aria-hidden /></span>
            <span className="button button-icon"><TextPlusIcon size={16} settings={settings} /></span>
            <span className="button button-icon"><Type size={16} aria-hidden /></span>
          </span>
          <figcaption>In the bar, between Plus and Type</figcaption>
        </figure>
      </section>

      <form className="icon-editor-fields" onSubmit={event => { event.preventDefault(); save(); }}>
        {Object.entries(TEXT_PLUS_ICON_FIELDS).map(([key, { label, min, max, step }]) => {
          const value = settings[key as keyof TextPlusIconSettings];
          const set = (next: number) => { setSettings({ ...settings, [key]: next }); setStatus(''); };
          return (
            <label key={key}>
              <span>{label}</span>
              <input type="range" min={min} max={max} step={step} value={value} onChange={event => set(Number(event.target.value))} />
              <input type="number" min={min} max={max} step={step} value={value} onChange={event => set(Number(event.target.value))} />
            </label>
          );
        })}
        <div className="icon-editor-actions">
          <button type="button" className="button" disabled={isSaved} onClick={() => { setSettings(TEXT_PLUS_ICON); setStatus(''); }}>Revert to saved</button>
          <button type="submit" className="button button-primary" disabled={isSaved}>Save</button>
          <p role="status">{status || (isSaved ? 'Matches the saved icon' : 'Unsaved changes')}</p>
        </div>
      </form>
    </main>
  );
}
