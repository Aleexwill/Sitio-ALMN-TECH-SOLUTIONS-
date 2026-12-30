'use client';
// Sección "Soluciones" del sitio: muestra los servicios activos que se cargan en el panel
// (Admin → Servicios). Mientras carga, o si la base no responde, usa la lista fija del sitio.
import { usePublicServices } from '@/lib/services';

export function SolutionsGrid() {
  const services = usePublicServices();
  return (
    <div className="modules">
      {services.map((m, i) => (
        <article key={m.id} className="module">
          <div className="module-top">
            <code>MOD-{String(i + 1).padStart(2, '0')}</code>
            <span className="module-led" aria-hidden="true" />
          </div>
          <h3>{m.title}</h3>
          {m.description && <p>{m.description}</p>}
          {m.tags.length > 0 && (
            <ul className="tags">
              {m.tags.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </article>
      ))}
    </div>
  );
}
