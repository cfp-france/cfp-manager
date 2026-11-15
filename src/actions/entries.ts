'use server'
import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

export async function submitTimeEntry(formData: FormData) {
 const s = createClient()
 const session_id = formData.get('session_id') as string
 const isDraft = formData.get('draft') === '1'

 const { data: { user } } = await s.auth.getUser()
 if (!user) return
 const { data: trainer } = await s.from('trainers').select('id').eq('user_id', user.id).single()
 const { data: session } = await s.from('mission_sessions').select('session_date, trainer_id').eq('id', session_id).single()
 if (!trainer || !session || session.trainer_id !== trainer.id) return

 const blocks = formData.getAll('blocks').map((v) => Number(v))
 const skill_ids = formData.getAll('skills').map((v) => String(v))

 // Robustesse : s'il existait plusieurs lignes (bug historique), on prend la plus récente
 // et on l'update plutôt que d'en créer une nouvelle qui écraserait les anciennes données affichées.
 const { data: existingRows } = await s.from('time_entries')
   .select('id, status, created_by_admin, needs_trainer_pedagogy, validated_at, validated_by')
   .eq('session_id', session_id)
   .order('created_at', { ascending: false })
   .limit(1)
 const existing = existingRows?.[0]

 // Cas spécial : séance déclarée ET validée par l'admin, avec déroulé pédagogique en attente.
 // Quand le formateur vient juste compléter le déroulé, on conserve la validation
 // (l'admin ne veut pas avoir à revalider les heures qu'il avait déjà actées pour sa facturation).
 const preserveAdminValidation = !!(existing
   && existing.created_by_admin
   && existing.needs_trainer_pedagogy
   && existing.status === 'validated')

 const promotion = ((formData.get('promotion') as string) || '').trim() || null
 const matiere = ((formData.get('matiere') as string) || '').trim() || null

 // Promotion + matière obligatoires pour une SOUMISSION (pas pour un brouillon)
 if (!isDraft && (!promotion || !matiere)) {
  return redirect(`/sessions/${session_id}?error=` + encodeURIComponent(
   'La promotion (classe) et la matière sont obligatoires pour soumettre la saisie.'))
 }

 const payload: any = {
 session_id,
 trainer_id: trainer.id,
 work_date: session.session_date,
 actual_start: formData.get('actual_start'),
 actual_end: formData.get('actual_end'),
 break_minutes: Number(formData.get('break_minutes') ?? 60),
 adjustment_reason: (formData.get('adjustment_reason') as string) || null,
 competence_blocks_targeted: blocks,
 skill_ids,
 content_covered: (formData.get('content_covered') as string) || null,
 pedagogical_supports: (formData.get('pedagogical_supports') as string) || null,
 work_done: (formData.get('work_done') as string) || null,
 points_to_review: (formData.get('points_to_review') as string) || null,
 program_completion: formData.get('program_completion') ? Number(formData.get('program_completion')) : null,
 promotion,
 matiere,
 // Si l'admin avait validé les heures : on garde 'validated' ; sinon logique habituelle.
 status: preserveAdminValidation ? 'validated' : (isDraft ? 'draft' : 'submitted'),
 validated_at: preserveAdminValidation ? existing!.validated_at : null,
 validated_by: preserveAdminValidation ? existing!.validated_by : null,
 admin_comment: null,
 // Le formateur vient de compléter sa saisie → plus besoin de rappel "déroulé à compléter"
 needs_trainer_pedagogy: false,
 }

 if (existing) {
 await s.from('time_entries').update(payload).eq('id', existing.id)
 } else {
 await s.from('time_entries').insert(payload)
 }

 // Fichiers de supports pédagogiques attachés au même formulaire :
 // on les uploade dans le même geste que la saisie pour ne pas perdre l'état du formulaire.
 const files = formData.getAll('pedagogical_files') as File[]
 const uploadedNames: string[] = []
 const failed: string[] = []
 for (const file of files) {
   if (!file || typeof file === 'string' || file.size === 0) continue
   if (file.size > 20 * 1024 * 1024) { failed.push(`${file.name} (trop volumineux, > 20 Mo)`); continue }
   const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60)}`
   const path = `${session_id}/${safeName}`
   const buf = await file.arrayBuffer()
   const { error: upErr } = await s.storage.from('session-docs').upload(path, buf, {
     contentType: file.type || 'application/octet-stream',
     upsert: false,
   })
   if (upErr) { failed.push(`${file.name} (${upErr.message})`); continue }
   await s.from('session_documents').insert({
     session_id,
     trainer_id: trainer.id,
     label: file.name,
     storage_path: path,
     mime_type: file.type || null,
     size_bytes: file.size,
     uploaded_by: user.id,
   })
   uploadedNames.push(file.name)
 }

 revalidatePath('/sessions'); revalidatePath('/home'); revalidatePath(`/sessions/${session_id}`)

 // Construire le message de retour
 let msg = isDraft ? 'Saisie enregistrée en brouillon.' : 'Saisie soumise pour validation.'
 if (uploadedNames.length > 0) msg += ` ${uploadedNames.length} support(s) téléversé(s).`
 if (failed.length > 0) msg += ` Échec : ${failed.join(', ')}.`
 const toastType = failed.length > 0 ? 'error' : 'info'
 redirect(`/sessions/${session_id}?toast=` + encodeURIComponent(msg) + '&toast_type=' + toastType)
}

export async function validateEntry(formData: FormData) {
 const s = createClient()
 const entry_id = formData.get('entry_id') as string
 const { data: { user } } = await s.auth.getUser()
 await s.from('time_entries').update({
 status: 'validated', validated_by: user?.id, validated_at: new Date().toISOString(),
 }).eq('id', entry_id)
 revalidatePath('/validation'); revalidatePath('/dashboard')
 redirect('/validation?toast=' + encodeURIComponent('Saisie validée. Heures prises en compte dans le tableau de bord et la facturation.'))
}

/**
 * Modifie les heures effectives d'une saisie (par l'admin, depuis la page Validation).
 * Utile quand le formateur s'est trompé en déclarant plus d'heures que prévu.
 * Recalcule hours_actual automatiquement si actual_start/end/break_minutes sont donnés.
 */
export async function editEntryHours(formData: FormData) {
  const s = createClient()
  const entry_id = formData.get('entry_id') as string
  if (!entry_id) return

  // Normalise les heures sous format HH:MM (le navigateur peut renvoyer HH:MM:SS)
  const normTime = (v: string | null) => {
    if (!v) return null
    const parts = v.split(':')
    return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : v
  }
  const actual_start = normTime((formData.get('actual_start') as string) || null)
  const actual_end = normTime((formData.get('actual_end') as string) || null)
  const breakRaw = formData.get('break_minutes') as string | null
  let break_minutes = breakRaw != null && breakRaw !== '' ? Number(breakRaw) : null
  const hoursRaw = formData.get('hours_actual') as string | null
  const hours_actual_override = hoursRaw != null && hoursRaw !== '' ? Number(hoursRaw) : null
  const adjustment_reason = (formData.get('adjustment_reason') as string) || null
  const deductLunch = formData.get('deduct_lunch') === '1'

  // Si la case "déduire 1h pause déjeuner" est cochée, on garantit 60 min de pause minimum
  if (deductLunch) {
    break_minutes = Math.max(break_minutes ?? 0, 60)
  }

  // IMPORTANT : hours_actual est une colonne GENERATED en base — on ne peut pas l'écrire.
  // On ajuste donc start / end / break_minutes et la base recalcule automatiquement.
  //
  // Si l'admin veut fixer un total précis via "Heures nettes" :
  //   on garde actual_start, et on recalcule actual_end pour que
  //   (end - start) - break = heures_voulues
  const payload: any = { adjustment_reason }

  let computedHours: number | null = null

  if (actual_start && actual_end && break_minutes != null && !isNaN(break_minutes)) {
    // Mode "ajuster depuis start/end/break"
    const [sh, sm] = actual_start.split(':').map(Number)
    const [eh, em] = actual_end.split(':').map(Number)
    const diffMin = (eh * 60 + em) - (sh * 60 + sm) - break_minutes
    computedHours = Math.max(0, Math.round((diffMin / 60) * 100) / 100)
    payload.actual_start = actual_start
    payload.actual_end = actual_end
    payload.break_minutes = break_minutes
  } else if (hours_actual_override != null && !isNaN(hours_actual_override) && actual_start) {
    // Mode "fixer un total manuel" — on ajuste end_time pour atteindre ce total
    const targetHours = Math.max(0, hours_actual_override - (deductLunch ? 1 : 0))
    const brk = deductLunch ? 60 : (break_minutes ?? 60)
    const [sh, sm] = actual_start.split(':').map(Number)
    const totalMinNeeded = Math.round(targetHours * 60) + brk
    const endMin = sh * 60 + sm + totalMinNeeded
    const endH = Math.floor(endMin / 60)
    const endM = endMin % 60
    const newEnd = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`
    payload.actual_start = actual_start
    payload.actual_end = newEnd
    payload.break_minutes = brk
    computedHours = targetHours
  }

  const { error } = await s.from('time_entries').update(payload).eq('id', entry_id)
  if (error) {
    console.error('[editEntryHours] erreur SQL', error)
    redirect('/validation?toast=' + encodeURIComponent('Erreur : ' + error.message) + '&toast_type=error')
  }
  revalidatePath('/validation', 'page')
  revalidatePath('/dashboard')
  const return_to = (formData.get('return_to') as string) || '/validation'
  const msg = computedHours != null
    ? `Saisie mise à jour : ${Math.floor(computedHours)}h${String(Math.round((computedHours % 1) * 60)).padStart(2, '0')}`
    : 'Saisie mise à jour.'
  const sep = return_to.includes('?') ? '&' : '?'
  redirect(return_to + sep + 'toast=' + encodeURIComponent(msg))
}

/**
 * Change le CFA de la mission liée à une saisie (correction d'erreur par l'admin
 * depuis la page Validation). Applique le changement sur toutes les séances de
 * la mission pour que la facturation CFA pointe au bon endroit.
 * Si la saisie est une séance hors planning (pas de mission), change juste le CFA
 * de la séance elle-même.
 */
export async function changeEntryCfa(formData: FormData) {
 const s = createClient()
 const entry_id = formData.get('entry_id') as string
 const new_cfa_id = formData.get('cfa_id') as string
 if (!entry_id || !new_cfa_id) return

 // Récupérer la séance et sa mission
 const { data: entry } = await s.from('time_entries')
 .select('session_id, session:mission_sessions(id, mission_id)')
 .eq('id', entry_id).single()
 if (!entry) return

 const se: any = entry.session
 if (se?.mission_id) {
 // Cas 1 : mission planifiée → change le CFA de la mission + propage aux séances
 await s.from('missions').update({ cfa_id: new_cfa_id }).eq('id', se.mission_id)
 await s.from('mission_sessions').update({ cfa_id: new_cfa_id }).eq('mission_id', se.mission_id)
 } else if (se?.id) {
 // Cas 2 : séance hors planning → change juste le CFA de la séance
 await s.from('mission_sessions').update({ cfa_id: new_cfa_id }).eq('id', se.id)
 }
 revalidatePath('/validation')
 redirect('/validation?toast=' + encodeURIComponent('CFA mis à jour sur la saisie.'))
}

/**
 * Dévalide une saisie précédemment validée (si l'admin a validé par erreur).
 * Remet la saisie en file d'attente avec le statut 'submitted'.
 */
export async function unvalidateEntry(formData: FormData) {
 const s = createClient()
 const entry_id = formData.get('entry_id') as string
 if (!entry_id) return
 await s.from('time_entries').update({
 status: 'submitted',
 validated_by: null,
 validated_at: null,
 admin_comment: null,
 }).eq('id', entry_id)
 revalidatePath('/validation')
 revalidatePath('/dashboard')
 const return_to = (formData.get('return_to') as string) || '/dashboard'
 const sep = return_to.includes('?') ? '&' : '?'
 redirect(return_to + sep + 'toast=' + encodeURIComponent('Saisie dévalidée. Elle retourne en file d\'attente.') + '&toast_type=info')
}

/**
 * Permet au formateur de supprimer une séance qu'il a lui-même déclarée en se trompant.
 * - Si la séance est "self_declared" (déclarée hors planning) : on supprime la séance ET la saisie
 * - Sinon (séance issue d'une mission planifiée) : on supprime uniquement la time_entry ;
 *   la séance planifiée reste pour que le formateur puisse re-saisir correctement.
 * - Impossible de supprimer une saisie déjà validée (il faut passer par l'admin pour dévalider).
 */
export async function deleteMyEntry(formData: FormData) {
  const s = createClient()
  const { data: { user } } = await s.auth.getUser()
  if (!user) return
  const { data: trainer } = await s.from('trainers').select('id').eq('user_id', user.id).single()
  if (!trainer) return

  const session_id = formData.get('session_id') as string
  if (!session_id) return

  const { data: session } = await s.from('mission_sessions')
    .select('id, trainer_id, self_declared, time_entries(id, status)')
    .eq('id', session_id).single()
  if (!session || session.trainer_id !== trainer.id) return

  const te: any = Array.isArray(session.time_entries) ? session.time_entries[0] : null
  if (te?.status === 'validated') {
    redirect('/sessions?toast=' + encodeURIComponent('Cette saisie est validée. Demandez à l\'admin de la dévalider avant de supprimer.') + '&toast_type=error')
  }

  // Supprime la time_entry si elle existe
  if (te?.id) await s.from('time_entries').delete().eq('id', te.id)

  // Si la séance est hors planning, on la supprime aussi
  if ((session as any).self_declared) {
    await s.from('session_documents').delete().eq('session_id', session_id)
    await s.from('mission_sessions').delete().eq('id', session_id)
    revalidatePath('/sessions')
    redirect('/sessions?toast=' + encodeURIComponent('Séance supprimée.') + '&toast_type=info')
  }

  revalidatePath('/sessions')
  redirect(`/sessions/${session_id}?toast=` + encodeURIComponent('Saisie supprimée. La séance reste au planning pour une nouvelle saisie.') + '&toast_type=info')
}

export async function refuseEntry(formData: FormData) {
 const s = createClient()
 const entry_id = formData.get('entry_id') as string
 const motif = (formData.get('motif') as string) || 'Non précisé'
 await s.from('time_entries').update({ status: 'refused', admin_comment: motif }).eq('id', entry_id)
 revalidatePath('/validation')
 redirect('/validation?toast=' + encodeURIComponent('Saisie refusée. Le formateur en est informé.') + '&toast_type=info')
}

/**
 * Déclaration d'une séance hors planning par le formateur.
 * Crée une mission_session (self_declared=true) + une time_entry (status='submitted')
 * qui iront dans la file de validation admin.
 */
export async function declareSession(formData: FormData) {
 const s = createClient()
 const { data: { user } } = await s.auth.getUser()
 if (!user) return
 const { data: trainer } = await s.from('trainers').select('id').eq('user_id', user.id).single()
 if (!trainer) return

 const cfa_id = formData.get('cfa_id') as string
 // Mission : laissée à l'admin (plus demandée au formateur dans l'UI)
 const mission_id = (formData.get('mission_id') as string) || null
 const formation_id = (formData.get('formation_id') as string) || null
 const declared_class_label = (formData.get('declared_class_label') as string) || null
 const session_date = formData.get('session_date') as string
 const start_time = formData.get('start_time') as string
 const end_time = formData.get('end_time') as string
 const break_minutes = Number(formData.get('break_minutes') ?? 60)
 const room = (formData.get('room') as string) || null

 const promotion = ((formData.get('promotion') as string) || '').trim() || declared_class_label || null
 const matiere = ((formData.get('matiere') as string) || '').trim() || null

 const missing: string[] = []
 if (!cfa_id) missing.push('CFA')
 if (!session_date) missing.push('date')
 if (!start_time) missing.push('heure de début')
 if (!end_time) missing.push('heure de fin')
 if (!promotion && !formation_id && !declared_class_label) missing.push('promotion / classe')
 if (!matiere) missing.push('matière')
 if (missing.length > 0) {
  return redirect('/declare-session?error=' + encodeURIComponent(
   `Champ(s) obligatoire(s) manquant(s) : ${missing.join(', ')}.`))
 }

 // 1. Créer la mission_session avec self_declared=true
 const { data: session, error: sessErr } = await s.from('mission_sessions').insert({
 cfa_id,
 mission_id,
 formation_id,
 declared_class_label,
 session_date,
 start_time,
 end_time,
 break_minutes,
 room,
 trainer_id: trainer.id,
 self_declared: true,
 declared_by_trainer_id: trainer.id,
 status: 'realized',
 }).select('id').single()

 if (sessErr || !session) {
  console.error('declareSession session error:', sessErr)
  return redirect('/declare-session?error=' + encodeURIComponent(
   sessErr?.message ?? 'Erreur lors de la création de la séance.'))
 }

 // 2. Créer le time_entry lié (status='submitted' → visible dans la file admin)
 const blocks = formData.getAll('blocks').map((v) => Number(v))
 const skill_ids = formData.getAll('skills').map((v) => String(v))

 await s.from('time_entries').insert({
 session_id: session.id,
 trainer_id: trainer.id,
 work_date: session_date,
 actual_start: start_time,
 actual_end: end_time,
 break_minutes,
 competence_blocks_targeted: blocks,
 skill_ids,
 content_covered: (formData.get('content_covered') as string) || null,
 pedagogical_supports: (formData.get('pedagogical_supports') as string) || null,
 work_done: (formData.get('work_done') as string) || null,
 points_to_review: (formData.get('points_to_review') as string) || null,
 program_completion: formData.get('program_completion') ? Number(formData.get('program_completion')) : null,
 trainer_comment: (formData.get('trainer_comment') as string) || null,
 promotion,
 matiere,
 status: 'submitted',
 })

 revalidatePath('/sessions'); revalidatePath('/home'); revalidatePath('/validation')
 // Redirection vers la fiche de la nouvelle séance pour que le formateur puisse
 // téléverser ses supports pédagogiques si besoin.
 redirect(`/sessions/${session.id}?toast=` + encodeURIComponent('Séance déclarée. Vous pouvez attacher vos supports pédagogiques ci-dessous si besoin.'))
}

/**
 * Admin : déclarer une séance oubliée à la place d'un formateur.
 * Si `validate_now=1` et le déroulé pédagogique est rempli : status='validated' direct.
 * Sinon status='submitted' (si pédagogie fournie) ou 'submitted' + needs_trainer_pedagogy=true
 * (si l'admin laisse le déroulé pédagogique vide → le formateur doit compléter).
 */
export async function adminDeclareSessionForTrainer(formData: FormData) {
 const s = createClient()
 const { data: { user } } = await s.auth.getUser()
 if (!user) redirect('/login')

 const trainer_id = formData.get('trainer_id') as string
 const cfa_id = formData.get('cfa_id') as string
 const mission_id = (formData.get('mission_id') as string) || null
 const formation_id = (formData.get('formation_id') as string) || null
 const declared_class_label = (formData.get('declared_class_label') as string) || null
 const session_date = formData.get('session_date') as string
 const start_time = formData.get('start_time') as string
 const end_time = formData.get('end_time') as string
 const break_minutes = Number(formData.get('break_minutes') ?? 60)
 const room = (formData.get('room') as string) || null
 const validate_now = formData.get('validate_now') === '1'

 if (!trainer_id || !cfa_id || !session_date || !start_time || !end_time) {
  return redirect('/declare-for-trainer?error=' + encodeURIComponent('Champs obligatoires manquants.'))
 }
 if (!formation_id && !declared_class_label && !mission_id) {
  return redirect('/declare-for-trainer?error=' + encodeURIComponent('Précisez une mission, une formation ou une classe.'))
 }

 // Y a-t-il déjà une séance pour ce formateur à ce créneau exact ? (évite collision avec
 // l'index unique uniq_mission_sessions_trainer_slot et permet de compléter une séance
 // oubliée au lieu d'en créer une nouvelle doublon).
 const { data: existingSession } = await s.from('mission_sessions')
  .select('id, mission_id, cfa_id, time_entries(id, status)')
  .eq('trainer_id', trainer_id)
  .eq('session_date', session_date)
  .eq('start_time', start_time)
  .eq('end_time', end_time)
  .maybeSingle()

 let sessionId: string
 if (existingSession) {
  const teArr = Array.isArray((existingSession as any).time_entries)
   ? (existingSession as any).time_entries
   : ((existingSession as any).time_entries ? [(existingSession as any).time_entries] : [])
  if (teArr.length > 0) {
   // Saisie déjà présente → message explicite selon le statut réel
   const statuses = teArr.map((t: any) => t.status).filter(Boolean)
   const hasValidated = statuses.includes('validated')
   const hasSubmitted = statuses.includes('submitted')
   const hasRefused = statuses.includes('refused')
   const hasDraft = statuses.includes('draft')
   let msg = 'Une séance avec saisie existe déjà à ce créneau pour ce formateur. '
   if (hasValidated) msg += 'La saisie est déjà VALIDÉE — rien à faire, elle est comptabilisée. Vous pouvez la consulter depuis le tableau de bord.'
   else if (hasSubmitted) msg += 'La saisie est SOUMISE — allez dans « Validation des heures » pour la valider ou la refuser.'
   else if (hasRefused) msg += 'La saisie a été REFUSÉE précédemment — le formateur doit la corriger et la re-soumettre.'
   else if (hasDraft) msg += 'Une saisie est en BROUILLON côté formateur — demandez-lui de la soumettre.'
   return redirect('/declare-for-trainer?error=' + encodeURIComponent(msg))
  }
  // Séance existante sans saisie → on complète : on rattache le contexte si besoin et on crée la time_entry
  const patch: any = { break_minutes, room: room ?? null }
  if (!existingSession.mission_id && mission_id) patch.mission_id = mission_id
  if (!existingSession.cfa_id && cfa_id) patch.cfa_id = cfa_id
  if (formation_id) patch.formation_id = formation_id
  if (declared_class_label) patch.declared_class_label = declared_class_label
  await s.from('mission_sessions').update(patch).eq('id', existingSession.id)
  sessionId = existingSession.id as string
 } else {
  const { data: session, error: sessErr } = await s.from('mission_sessions').insert({
   cfa_id,
   mission_id,
   formation_id,
   declared_class_label,
   session_date,
   start_time,
   end_time,
   break_minutes,
   room,
   trainer_id,
   self_declared: true,
   declared_by_trainer_id: null, // déclarée par l'admin, pas par le formateur
   status: 'realized',
  }).select('id').single()
  if (sessErr || !session) return redirect('/declare-for-trainer?error=' + encodeURIComponent(sessErr?.message ?? 'Erreur création séance'))
  sessionId = session.id as string
 }

 const blocks = formData.getAll('blocks').map((v) => Number(v))
 const skill_ids = formData.getAll('skills').map((v) => String(v))
 const content_covered = (formData.get('content_covered') as string) || null
 const pedagogical_supports = (formData.get('pedagogical_supports') as string) || null
 const work_done = (formData.get('work_done') as string) || null
 const points_to_review = (formData.get('points_to_review') as string) || null
 const promotion = ((formData.get('promotion') as string) || '').trim() || declared_class_label || null
 const matiere = ((formData.get('matiere') as string) || '').trim() || null

 // L'admin a-t-il renseigné le déroulé pédagogique ?
 const pedagogyProvided = !!content_covered || blocks.length > 0 || skill_ids.length > 0

 await s.from('time_entries').insert({
  session_id: sessionId,
  trainer_id,
  work_date: session_date,
  actual_start: start_time,
  actual_end: end_time,
  break_minutes,
  competence_blocks_targeted: blocks,
  skill_ids,
  content_covered,
  pedagogical_supports,
  work_done,
  points_to_review,
  promotion,
  matiere,
  // Validation indépendante du déroulé : l'admin peut valider les heures
  // pour sa facturation même si le formateur doit encore compléter le déroulé.
  status: validate_now ? 'validated' : 'submitted',
  validated_at: validate_now ? new Date().toISOString() : null,
  validated_by: validate_now ? user.id : null,
  created_by_admin: true,
  // Si l'admin n'a pas rempli la pédagogie → le formateur doit la compléter
  // (reste true même si l'admin a validé les heures, pour le suivi admin).
  needs_trainer_pedagogy: !pedagogyProvided,
 })

 revalidatePath('/validation')
 revalidatePath('/invoicing')
 revalidatePath('/pedagogy-pending')
 const toast = validate_now
  ? (pedagogyProvided
    ? 'Séance déclarée et validée.'
    : 'Séance validée. Le formateur devra compléter le déroulé pédagogique (vous pourrez le suivre dans « Déroulés à compléter »).')
  : (!pedagogyProvided
    ? 'Séance déclarée. Le formateur devra compléter le déroulé pédagogique.'
    : 'Séance déclarée, en attente de validation.')
 redirect('/declare-for-trainer?toast=' + encodeURIComponent(toast))
}

/**
 * Admin : rattacher une séance auto-déclarée à une mission existante (pendant la validation)
 */
export async function attachSessionToMission(formData: FormData) {
 const s = createClient()
 const session_id = formData.get('session_id') as string
 const mission_id = (formData.get('mission_id') as string) || null
 if (!session_id) return
 await s.from('mission_sessions').update({ mission_id }).eq('id', session_id)
 revalidatePath('/validation')
}
