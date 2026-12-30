// Catálogo de servicios: lo edita el admin y se muestra en el sitio, en los formularios de proyecto
// y en el editor de presupuestos (este último con el precio de referencia).
'use client';
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { solutions } from './site';

export interface PublicService {
  id: string;
  title: string;
  description: string;
  tags: string[];
  position: number;
}

export interface Service extends PublicService {
  price: number | null;
  price_unit: string;
  currency: string;
  active: boolean;
}

export type ServiceFields = Pick<
  Service,
  'title' | 'description' | 'tags' | 'price' | 'price_unit' | 'currency' | 'active'
>;

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** Lista fija que ya tenía el sitio: se usa mientras carga o si la base no responde. */
export const FALLBACK_SERVICES: PublicService[] = solutions.map((s, i) => ({
  id: s.id,
  title: s.title,
  description: s.text,
  tags: s.tags,
  position: i + 1,
}));

export async function listPublicServices() {
  return (check(await supabase().rpc('web_public_services')) ?? []) as PublicService[];
}

/** Servicios activos para el sitio y los formularios (con la lista fija como respaldo). */
export function usePublicServices() {
  const [services, setServices] = useState<PublicService[]>(FALLBACK_SERVICES);
  useEffect(() => {
    let alive = true;
    listPublicServices()
      .then((s) => alive && s.length > 0 && setServices(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return services;
}

export async function listServices() {
  return check(
    await supabase()
      .from('web_services')
      .select('*')
      .order('position')
      .order('created_at')
      .overrideTypes<Service[], { merge: false }>(),
  );
}

export async function createService(fields: ServiceFields, position: number) {
  check(
    await supabase()
      .from('web_services')
      .insert({ ...fields, position }),
  );
}

export async function updateService(id: string, fields: Partial<ServiceFields>) {
  check(await supabase().from('web_services').update(fields).eq('id', id));
}

export async function deleteService(id: string) {
  check(await supabase().from('web_services').delete().eq('id', id));
}

/** Guarda el orden mostrado (1, 2, 3…). */
export async function reorderServices(ids: string[]) {
  for (const [i, id] of ids.entries()) {
    check(
      await supabase()
        .from('web_services')
        .update({ position: i + 1 })
        .eq('id', id),
    );
  }
}
