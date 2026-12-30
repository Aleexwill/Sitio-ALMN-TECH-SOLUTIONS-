// Casos de prueba: el equipo los carga y envía; el cliente los ejecuta y registra el resultado
// (aprobado, falló o bloqueado) con comentario y capturas. Si falla, el equipo lo corrige y vuelve a prueba.
import { supabase } from './supabase';

export type TestStatus = 'borrador' | 'pendiente' | 'aprobado' | 'fallido' | 'bloqueado';
export type TestResult = 'aprobado' | 'fallido' | 'bloqueado';
export type RunResult = TestResult | 'corregido' | 'reabierto';
export type TestPriority = 'alta' | 'media' | 'baja';

export const TEST_STATUS_LABEL: Record<TestStatus, string> = {
  borrador: 'Borrador',
  pendiente: 'Por probar',
  aprobado: 'Aprobado',
  fallido: 'Falló',
  bloqueado: 'Bloqueado',
};
export const RUN_RESULT_LABEL: Record<RunResult, string> = {
  aprobado: 'Aprobado',
  fallido: 'Falló',
  bloqueado: 'Bloqueado',
  corregido: 'Corregido por el equipo',
  reabierto: 'Reabierto para volver a probar',
};
export const PRIORITY_LABEL: Record<TestPriority, string> = { alta: 'Alta', media: 'Media', baja: 'Baja' };

export interface TestRun {
  id: string;
  case_id: string;
  round: number;
  result: RunResult;
  comment: string;
  evidence: string[];
  author_id: string | null;
  created_at: string;
  author: { full_name: string; email: string } | null;
}

export interface TestCase {
  id: string;
  project_id: string;
  phase_id: string | null;
  number: number;
  title: string;
  preconditions: string;
  steps: string[];
  expected: string;
  priority: TestPriority;
  due_date: string | null;
  status: TestStatus;
  round: number;
  position: number;
  sent_at: string | null;
  last_result_at: string | null;
  created_at: string;
  phase: { title: string } | null;
  runs: TestRun[];
}

export type TestCaseFields = Pick<
  TestCase,
  'phase_id' | 'title' | 'preconditions' | 'steps' | 'expected' | 'priority' | 'due_date'
>;

export const TEST_BUCKET = 'web-pruebas';
export const MAX_EVIDENCE = 6;
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const caseCode = (n: number) => `CP-${String(n).padStart(3, '0')}`;

const SELECT =
  '*, phase:web_project_phases(title), runs:web_test_runs(*, author:web_profiles!web_test_runs_author_id_fkey(full_name,email))';

export async function listTestCases(projectIds: string[]) {
  if (projectIds.length === 0) return [];
  const rows = check(
    await supabase()
      .from('web_test_cases')
      .select(SELECT)
      .in('project_id', projectIds)
      .order('position')
      .order('number')
      .overrideTypes<TestCase[], { merge: false }>(),
  );
  for (const r of rows) r.runs.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return rows;
}

export async function createTestCase(projectId: string, createdBy: string, f: TestCaseFields) {
  check(
    await supabase()
      .from('web_test_cases')
      .insert({ ...f, project_id: projectId, created_by: createdBy }),
  );
}

export async function updateTestCase(id: string, f: Partial<TestCaseFields> & { status?: 'borrador' | 'pendiente' }) {
  check(await supabase().from('web_test_cases').update(f).eq('id', id));
}

export async function deleteTestCase(c: TestCase) {
  const files = c.runs.flatMap((r) => r.evidence);
  check(await supabase().from('web_test_cases').delete().eq('id', c.id));
  if (files.length) await supabase().storage.from(TEST_BUCKET).remove(files);
}

/** Envía al cliente todos los borradores del proyecto; devuelve cuántos. */
export async function sendTestCases(projectId: string) {
  return check(await supabase().rpc('web_send_test_cases', { p_project: projectId })) as number;
}

/** El equipo devuelve a prueba un caso fallido/bloqueado (corregido) o reabre uno aprobado. */
export async function retestCase(id: string, comment: string) {
  check(await supabase().rpc('web_retest_test_case', { p_case: id, p_comment: comment }));
}

/** El cliente registra el resultado. Las capturas se suben antes y se envían sus rutas. */
export async function recordResult(c: TestCase, result: TestResult, comment: string, files: File[]) {
  const sb = supabase();
  const paths: string[] = [];
  try {
    for (const file of files) {
      const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const path = `${c.project_id}/${c.id}/${crypto.randomUUID()}.${ext}`;
      const up = await sb.storage.from(TEST_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw new Error(`No pudimos subir «${file.name}»: ${up.error.message}`);
      paths.push(path);
    }
    check(
      await sb.rpc('web_record_test_result', {
        p_case: c.id,
        p_result: result,
        p_comment: comment,
        p_evidence: paths,
      }),
    );
  } catch (e) {
    if (paths.length) await sb.storage.from(TEST_BUCKET).remove(paths);
    throw e;
  }
}

/** Enlaces temporales (1 hora) para ver las capturas. */
export async function evidenceUrls(paths: string[]) {
  if (paths.length === 0) return {} as Record<string, string>;
  const { data, error } = await supabase().storage.from(TEST_BUCKET).createSignedUrls(paths, 3600);
  if (error) throw new Error(error.message);
  return Object.fromEntries((data ?? []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl])) as Record<
    string,
    string
  >;
}

/** Resumen por estado (los borradores no cuentan para el cliente). */
export function testCounts(cases: Pick<TestCase, 'status'>[]) {
  const n = { total: 0, pendiente: 0, aprobado: 0, fallido: 0, bloqueado: 0, borrador: 0 };
  for (const c of cases) {
    n[c.status]++;
    if (c.status !== 'borrador') n.total++;
  }
  return n;
}
