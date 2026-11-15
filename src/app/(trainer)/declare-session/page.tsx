import { PageHeader } from '@/components/PageHeader'
import { createClient } from '@/lib/supabase/server'
import { requireTrainer } from '@/lib/utils'
import { declareSession } from '@/actions/entries'
import { PedagogyPicker } from '@/components/PedagogyPicker'
import { FormationClassPicker } from '@/components/FormationClassPicker'

export const dynamic = 'force-dynamic'

export default async function DeclareSessionPage({ searchParams }: { searchParams: { error?: string; toast?: string } }) {
 const { trainer } = await requireTrainer()
 const s = createClient()

 const [{ data: cfas }, { data: formationsRaw }] = await Promise.all([
 s.from('cfa').select('id, name, city').is('archived_at', null).order('name'),
 s.from('formations').select('id, code, name, competence_blocks(id, number, title, skills(id, number, label))').is('archived_at', null).order('name'),
 ])

 const formations = (formationsRaw ?? []).map((f: any) => ({
 id: f.id,
 code: f.code,
 name: f.name,
 blocks: (f.competence_blocks ?? [])
 .sort((a: any, b: any) => a.number - b.number)
 .map((b: any) => ({
 id: b.id, number: b.number, title: b.title,
 skills: (b.skills ?? []).sort((a: any, b: any) => a.number - b.number),
 })),
 }))

 if (!trainer) {
 return (
 <div>
 <PageHeader title="Déclarer une séance" />
 <div className="card p-8"><p className="text-sm">Votre compte n'est pas encore lié à une fiche formateur. Contactez l'administration CFP.</p></div>
 </div>
 )
 }

 if (!cfas || cfas.length === 0) {
 return (
 <div>
 <PageHeader title="Déclarer une séance" />
 <div className="card p-8">
 <p className="text-sm">Aucun CFA n'est encore enregistré dans le système. Demandez à l'administration CFP de créer le CFA concerné avant de pouvoir déclarer une séance.</p>
 </div>
 </div>
 )
 }

 return (
 <div>
 <PageHeader
 title="Déclarer une séance"
 subtitle="Pour une séance non planifiée initialement (remplacement de dernière minute, intervention ponctuelle...)"
 />

 {searchParams.error && (
 <div className="bg-red-50 border-l-4 border-red-500 p-3 rounded mb-4 text-sm">
  <b>⚠ Impossible d'enregistrer la déclaration :</b> {searchParams.error}
 </div>
 )}
 {searchParams.toast && (
 <div className="bg-green-50 border-l-4 border-green-500 p-3 rounded mb-4 text-sm">
  ✓ {searchParams.toast}
 </div>
 )}

 <div className="bg-blue-50 border-l-4 border-blue-500 p-3 rounded mb-5 text-sm text-blue-900">
 💡 <b>Rappel :</b> cette déclaration sera envoyée à l'administration CFP pour validation.
 </div>

 <form action={declareSession} className="space-y-5">
 <div className="card">
 <div className="card-header"><div className="card-title">① CFA et contexte</div></div>
 <div className="card-body grid grid-cols-1 md:grid-cols-2 gap-3">
 <div className="field md:col-span-2">
 <label>CFA <span className="text-red-600">*</span></label>
 <select name="cfa_id" required>
 <option value="">— Choisir un CFA —</option>
 {cfas.map(c => <option key={c.id} value={c.id}>{c.name}{c.city ? ` (${c.city})` : ''}</option>)}
 </select>
 <p className="text-[11px] text-gray-500 mt-1">Si le CFA n'apparaît pas, demandez à l'administration de le créer.</p>
 </div>
 <div className="md:col-span-2">
 <FormationClassPicker formations={formations.map(f => ({ id: f.id, code: f.code, name: f.name }))} />
 </div>
 </div>
 </div>

 <div className="card">
 <div className="card-header"><div className="card-title">② Date et horaires</div></div>
 <div className="card-body grid grid-cols-1 md:grid-cols-4 gap-3">
 <div className="field md:col-span-4"><label>Date de la séance <span className="text-red-600">*</span></label><input name="session_date" type="date" required max={new Date().toISOString().slice(0, 10)} /></div>
 <div className="field"><label>Heure début *</label><input name="start_time" type="time" defaultValue="09:00" required /></div>
 <div className="field"><label>Heure fin *</label><input name="end_time" type="time" defaultValue="17:00" required /></div>
 <div className="field"><label>Pause (min)</label><input name="break_minutes" type="number" defaultValue={60} min={0} /></div>
 <div className="field"><label>Salle (optionnel)</label><input name="room" placeholder="Ex : Salle B12" /></div>
 </div>
 </div>

 <div className="card">
 <div className="card-header">
 <div>
 <div className="card-title">③ Déroulé pédagogique (format CFP)</div>
 <div className="text-xs text-gray-500 mt-0.5">Renseignez ce que vous avez enseigné pendant cette séance.</div>
 </div>
 </div>
 <div className="card-body space-y-3">
 <PedagogyPicker formations={formations} fixedFormationId={null} />
 <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
 <div className="field"><label>Promotion / Classe <span className="text-red-600">*</span></label>
 <input name="promotion" required placeholder="Ex : BTS NDRC Promo 1" />
 </div>
 <div className="field"><label>Matière enseignée <span className="text-red-600">*</span></label>
 <input name="matiere" required placeholder="Ex : Négociation vente, Bloc 2, CEJM" />
 </div>
 </div>
 <div className="field"><label>Contenu abordé <span className="text-red-600">*</span></label>
 <textarea name="content_covered" rows={2} required placeholder="Détail des chapitres, sujets, cas pratiques" /></div>
 <div className="field"><label>Supports pédagogiques utilisés (description)</label>
 <textarea name="pedagogical_supports" rows={2} placeholder="Ex : Diaporama, étude de cas, jeux de rôle, DST" />
 <p className="text-[11px] text-gray-500 mt-1"> Vous pourrez téléverser les fichiers de supports (PDF, diapos, exercices...) juste après avoir soumis la déclaration.</p>
 </div>
 <div className="field"><label>Travail effectué / Avancement</label>
 <textarea name="work_done" rows={3} placeholder="Simulations, jeux de rôle, analyse, correction…" /></div>
 <div className="field"><label>Commentaire / Points à revoir</label>
 <textarea name="points_to_review" rows={2} placeholder="Difficultés rencontrées, points à approfondir" /></div>
 <div className="field"><label>Commentaire libre (contexte)</label>
 <textarea name="trainer_comment" rows={2} placeholder="Ex : remplacement de dernière minute, intervention ponctuelle…" /></div>
 </div>
 </div>

 <div className="flex justify-end gap-2">
 <button className="btn btn-primary"> Soumettre la déclaration</button>
 </div>
 <p className="text-xs text-gray-500 text-right">Après soumission, vous arriverez sur la fiche de votre séance pour y attacher les fichiers de supports pédagogiques si besoin.</p>
 </form>
 </div>
 )
}
