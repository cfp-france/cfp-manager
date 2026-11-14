import { PageHeader } from '@/components/PageHeader'
import { createClient } from '@/lib/supabase/server'
import { requireTrainer, fmtDate, fmtHours } from '@/lib/utils'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export default async function PedagogyExportPage({ searchParams }: { searchParams: { promotion?: string; matiere?: string } }) {
 const { trainer } = await requireTrainer()
 if (!trainer) return <div className="card p-6 text-sm">Pas de fiche formateur liée à votre compte.</div>

 const s = createClient()
 const selectedPromo = (searchParams.promotion ?? '').trim()
 const selectedMatiere = (searchParams.matiere ?? '').trim()

 // 1) Chargement des couples (promotion, matière) existants dans la base
 //    (toutes saisies validées, tous formateurs confondus)
 const { data: allValidated } = await s.from('time_entries')
  .select(`promotion, matiere, work_date,
   session:mission_sessions(declared_class_label,
     mission:missions(name, formation:formations(code)),
     formation:formations(code),
     template:weekly_schedule_slots!source_template_slot_id(label, formation:formations(code)))`)
  .eq('status', 'validated')

 // Normaliser : utiliser le champ time_entry en priorité puis fallback, pour
 // retrouver l'ensemble des promotions / matières disponibles.
 const promoSet = new Set<string>()
 const matBySelectedPromo = new Set<string>()
 for (const e of (allValidated ?? []) as any[]) {
  const promo = (e.promotion
    ?? e.session?.mission?.formation?.code
    ?? e.session?.formation?.code
    ?? e.session?.template?.formation?.code
    ?? e.session?.declared_class_label
    ?? '').trim()
  const mat = (e.matiere ?? e.session?.template?.label ?? e.session?.mission?.name ?? '').trim()
  if (promo) promoSet.add(promo)
  if (selectedPromo && promo === selectedPromo && mat) matBySelectedPromo.add(mat)
 }
 const allPromotions = Array.from(promoSet).sort()
 const matieresForPromo = Array.from(matBySelectedPromo).sort()

 // 2) Si promotion + matière sélectionnées : charger les séances détaillées
 let detailedEntries: any[] = []
 if (selectedPromo && selectedMatiere) {
  const { data: rows } = await s.from('time_entries')
   .select(`id, work_date, actual_start, actual_end, hours_actual, status,
     promotion, matiere, competence_blocks_targeted, skill_ids,
     content_covered, pedagogical_supports, work_done, points_to_review,
     trainer:trainers(first_name, last_name),
     session:mission_sessions(declared_class_label, room,
       formation:formations(code, name),
       cfa:cfa(name),
       mission:missions(name, formation:formations(code, name), cfa:cfa(name)),
       template:weekly_schedule_slots!source_template_slot_id(label, formation:formations(code, name), cfa:cfa(name)))`)
   .eq('status', 'validated')
   .order('work_date')
   .order('actual_start')
  detailedEntries = ((rows ?? []) as any[]).filter((e: any) => {
   const promo = (e.promotion
     ?? e.session?.mission?.formation?.code
     ?? e.session?.formation?.code
     ?? e.session?.template?.formation?.code
     ?? e.session?.declared_class_label
     ?? '').trim()
   const mat = (e.matiere ?? e.session?.template?.label ?? e.session?.mission?.name ?? '').trim()
   return promo === selectedPromo && mat === selectedMatiere
  })
 }

 // Enrichir les blocs/compétences pour l'affichage (resolve labels)
 const allSkillIds = Array.from(new Set(detailedEntries.flatMap(e => e.skill_ids ?? []))) as string[]
 const skillById = new Map<string, { label: string; blockTitle: string }>()
 if (allSkillIds.length > 0) {
  const { data: skillRows } = await s.from('skills')
   .select('id, number, label, block:competence_blocks(number, title)')
   .in('id', allSkillIds)
  for (const sk of (skillRows ?? []) as any[]) {
   skillById.set(sk.id, {
    label: `S${sk.number ?? '?'} — ${sk.label ?? ''}`,
    blockTitle: sk.block?.title ?? '',
   })
  }
 }

 const totalHours = detailedEntries.reduce((s, e: any) => s + Number(e.hours_actual ?? 0), 0)

 return (
  <div>
   <PageHeader
    title="Déroulé pédagogique — export PDF"
    subtitle="Sélectionnez votre classe et votre matière. Le déroulé regroupe toutes les séances validées de la matière, tous formateurs confondus."
   />

   {/* Barre de sélection — cachée à l'impression */}
   <form className="card p-3 mb-5 flex flex-wrap items-end gap-3 bg-brand-light/30 print:hidden">
    <div className="field mb-0 flex-1 min-w-[200px]">
     <label className="text-[11px] font-semibold text-navy">Classe / Promotion</label>
     <select name="promotion" defaultValue={selectedPromo} className="text-sm border rounded px-2 py-1 w-full" required>
      <option value="">— Choisir —</option>
      {allPromotions.map(p => <option key={p} value={p}>{p}</option>)}
     </select>
    </div>
    <div className="field mb-0 flex-1 min-w-[200px]">
     <label className="text-[11px] font-semibold text-navy">Matière</label>
     <select name="matiere" defaultValue={selectedMatiere} className="text-sm border rounded px-2 py-1 w-full"
       required disabled={!selectedPromo}>
      <option value="">— Choisir —</option>
      {matieresForPromo.map(m => <option key={m} value={m}>{m}</option>)}
     </select>
     {selectedPromo && matieresForPromo.length === 0 && (
      <p className="text-[10px] text-amber-700 mt-1">Aucune matière enregistrée pour cette classe.</p>
     )}
    </div>
    <button className="btn btn-primary">Afficher le déroulé</button>
    {selectedPromo && selectedMatiere && (
     <a href="javascript:window.print()" className="btn btn-success">📄 Imprimer / PDF</a>
    )}
   </form>

   {!selectedPromo || !selectedMatiere ? (
    <div className="card p-6 text-sm text-gray-500 print:hidden">
     Choisissez une classe puis une matière pour afficher le déroulé pédagogique et l'exporter en PDF.
    </div>
   ) : (
    <div className="pedagogy-print">
     <style>{`
       @media print {
         @page { size: A4 landscape; margin: 10mm; }
         html, body { background: white !important; }
         body > *:not(.pedagogy-print-root) { visibility: hidden; }
         .pedagogy-print, .pedagogy-print * { visibility: visible; }
         .pedagogy-print { position: absolute; left: 0; top: 0; width: 100%; padding: 0 !important; max-width: none !important; font-size: 9pt; }
         .print\\:hidden { display: none !important; }
         table { page-break-inside: auto; }
         tr { page-break-inside: avoid; page-break-after: auto; }
         thead { display: table-header-group; }
       }
     `}</style>

     {/* En-tête imprimable */}
     <div className="flex items-center justify-between mb-4 pb-3 border-b-2 border-navy">
      <div className="flex items-center gap-3">
       <div className="w-14 h-14 rounded-full bg-navy flex items-center justify-center text-white text-xl font-bold">CF</div>
       <div className="text-navy font-bold text-sm leading-tight">
        CENTRE DE<br />FORMATION DES<br />PROFESSIONNELS
       </div>
      </div>
      <div className="text-right text-[11px]">
       <div className="text-navy font-bold text-base">Déroulé pédagogique</div>
       <div><b>Classe :</b> {selectedPromo}</div>
       <div><b>Matière :</b> {selectedMatiere}</div>
       <div className="text-gray-600 mt-1">
        {detailedEntries.length} séance(s) · {fmtHours(totalHours)} au total
       </div>
      </div>
     </div>

     {detailedEntries.length === 0 ? (
      <div className="text-center text-gray-500 py-6 text-sm">Aucune séance validée pour cette classe et cette matière.</div>
     ) : (
      <table className="w-full border-collapse text-[10px]">
       <thead>
        <tr className="bg-navy text-white">
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'7%'}}>Date</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'7%'}}>Horaires</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'12%'}}>Formateur</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'18%'}}>Compétences visées</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'22%'}}>Contenu abordé</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'12%'}}>Supports</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'14%'}}>Travail effectué</th>
         <th className="border border-navy/60 p-1.5 text-left" style={{width:'8%'}}>Points à revoir</th>
        </tr>
       </thead>
       <tbody>
        {detailedEntries.map((e: any, i: number) => {
         const skills = (e.skill_ids ?? []).map((sid: string) => skillById.get(sid)?.label).filter(Boolean)
         return (
          <tr key={e.id} className={i % 2 === 0 ? 'bg-blue-50/40' : ''} style={{wordBreak:'break-word'}}>
           <td className="border border-gray-300 p-1 whitespace-nowrap">{fmtDate(e.work_date)}</td>
           <td className="border border-gray-300 p-1 whitespace-nowrap font-mono">
            {(e.actual_start ?? '').slice(0,5)}–{(e.actual_end ?? '').slice(0,5)}
           </td>
           <td className="border border-gray-300 p-1">
            {e.trainer ? `${e.trainer.last_name ?? ''} ${e.trainer.first_name ?? ''}`.trim() : '—'}
           </td>
           <td className="border border-gray-300 p-1 text-[9pt]">
            {skills.length > 0 ? skills.join(' · ') : '—'}
           </td>
           <td className="border border-gray-300 p-1">{e.content_covered || '—'}</td>
           <td className="border border-gray-300 p-1">{e.pedagogical_supports || '—'}</td>
           <td className="border border-gray-300 p-1">{e.work_done || '—'}</td>
           <td className="border border-gray-300 p-1">{e.points_to_review || '—'}</td>
          </tr>
         )
        })}
       </tbody>
       <tfoot>
        <tr className="bg-brand-light/50 font-semibold">
         <td colSpan={2} className="border border-gray-400 p-1.5 text-right">Total heures</td>
         <td colSpan={6} className="border border-gray-400 p-1.5">{fmtHours(totalHours)}</td>
        </tr>
       </tfoot>
      </table>
     )}

     <div className="mt-6 pt-3 border-t border-gray-300 text-[8pt] text-center text-gray-600 leading-snug">
      Déroulé extrait du CFP Manager — formateur demandeur : <b>{trainer.first_name} {trainer.last_name}</b> — généré le {fmtDate(new Date().toISOString().slice(0,10))}
     </div>
    </div>
   )}
  </div>
 )
}
