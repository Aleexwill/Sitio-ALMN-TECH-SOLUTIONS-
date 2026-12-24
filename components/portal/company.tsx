'use client';
import { useEffect, useState } from 'react';
import { Globe, Mail, MapPin, Phone } from 'lucide-react';
import { getCompanyInfo, type CompanyInfo } from '@/lib/db';

/** Datos de contacto de la empresa (Configuración → Datos de la empresa). */
export function useCompanyInfo() {
  const [info, setInfo] = useState<CompanyInfo>({});
  useEffect(() => {
    let alive = true;
    getCompanyInfo()
      .then((i) => alive && setInfo(i))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

const webLabel = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

/** Logo grande y contacto, para el encabezado de los documentos (cronograma, presupuesto). */
export function CompanyBrand({ info }: { info: CompanyInfo }) {
  return (
    <div className="doc-brand">
      <img src="/almn-projects-logo.png" alt={info.name || 'ALMN Projects'} width="397" height="143" />
      <ul className="doc-contact" aria-label="Contacto">
        {info.name && <li className="doc-contact-name">{info.name}</li>}
        {info.tax_id && <li>{info.tax_id}</li>}
        {info.email && (
          <li>
            <Mail size={13} aria-hidden /> <a href={`mailto:${info.email}`}>{info.email}</a>
          </li>
        )}
        {info.phone && (
          <li>
            <Phone size={13} aria-hidden /> {info.phone}
          </li>
        )}
        {info.web && (
          <li>
            <Globe size={13} aria-hidden />{' '}
            <a href={info.web} target="_blank" rel="noopener noreferrer">
              {webLabel(info.web)}
            </a>
          </li>
        )}
        {info.address && (
          <li>
            <MapPin size={13} aria-hidden /> {info.address}
          </li>
        )}
      </ul>
    </div>
  );
}

/** Línea de contacto para el pie del documento. */
export function companyFooter(info: CompanyInfo) {
  return [info.name || 'ALMN Projects', info.email, info.phone, info.web && webLabel(info.web)]
    .filter(Boolean)
    .join(' · ');
}
