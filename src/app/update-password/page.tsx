'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import Image from 'next/image'

export default function UpdatePasswordPage() {
 const supabase = createClient()
 const router = useRouter()
 const [password, setPassword] = useState('')
 const [confirm, setConfirm] = useState('')
 const [msg, setMsg] = useState<string | null>(null)
 const [msgType, setMsgType] = useState<'info' | 'success' | 'error'>('info')
 const [loading, setLoading] = useState(false)
 const [sessionReady, setSessionReady] = useState(false)

 useEffect(() => {
  // Au chargement, Supabase traite le token dans l'URL et établit une session temporaire.
  supabase.auth.getSession().then(({ data }) => {
   if (data.session) setSessionReady(true)
   else {
    setMsgType('error')
    setMsg('Lien invalide ou expiré. Redemandez un email de réinitialisation depuis la page de connexion.')
   }
  })
  // On écoute aussi l'évènement PASSWORD_RECOVERY (envoyé quand on arrive via le lien email)
  const { data: sub } = supabase.auth.onAuthStateChange((event) => {
   if (event === 'PASSWORD_RECOVERY') setSessionReady(true)
  })
  return () => { sub.subscription.unsubscribe() }
 }, [supabase])

 async function submit(e: React.FormEvent) {
  e.preventDefault()
  setMsg(null)
  if (password !== confirm) {
   setMsgType('error'); setMsg('Les deux mots de passe ne correspondent pas.')
   return
  }
  if (password.length < 8) {
   setMsgType('error'); setMsg('Le mot de passe doit contenir au moins 8 caractères.')
   return
  }
  setLoading(true)
  try {
   const { error } = await supabase.auth.updateUser({ password })
   if (error) throw error
   setMsgType('success')
   setMsg('Mot de passe mis à jour avec succès. Redirection vers l\'accueil…')
   setTimeout(() => { router.push('/'); router.refresh() }, 1500)
  } catch (e: any) {
   setMsgType('error'); setMsg(e.message)
  } finally { setLoading(false) }
 }

 return (
  <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-navy to-brand p-4">
   <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden">
    <div className="bg-navy text-white p-6 text-center">
     <div className="w-20 h-20 bg-white rounded-lg mx-auto grid place-items-center p-2">
      <Image src="/logo-cfp.png" alt="CFP" width={64} height={64} priority className="object-contain" />
     </div>
     <h1 className="mt-3 text-xl font-bold">Nouveau mot de passe</h1>
     <p className="text-sm opacity-80">CFP Manager</p>
    </div>
    <form onSubmit={submit} className="p-6 space-y-4">
     {!sessionReady && !msg && (
      <div className="text-sm text-gray-500 text-center">Vérification du lien…</div>
     )}
     {sessionReady && (
      <>
       <div className="bg-blue-50 border-l-4 border-blue-500 p-2 rounded text-xs text-blue-900">
        Choisissez un nouveau mot de passe (8 caractères minimum).
       </div>
       <div className="field">
        <label>Nouveau mot de passe</label>
        <input type="password" required minLength={8} value={password}
         onChange={e => setPassword(e.target.value)} autoComplete="new-password" />
       </div>
       <div className="field">
        <label>Confirmer le mot de passe</label>
        <input type="password" required minLength={8} value={confirm}
         onChange={e => setConfirm(e.target.value)} autoComplete="new-password" />
       </div>
      </>
     )}
     {msg && (
      <div className={`text-sm p-2 rounded border-l-4 ${
        msgType==='success' ? 'bg-green-50 text-green-800 border-green-500' :
        msgType==='error' ? 'bg-red-50 text-red-800 border-red-500' :
        'bg-amber-50 text-amber-800 border-amber-500'
      }`}>{msg}</div>
     )}
     {sessionReady && (
      <button type="submit" disabled={loading} className="btn btn-primary w-full justify-center">
       {loading ? '…' : 'Enregistrer le nouveau mot de passe'}
      </button>
     )}
     <a href="/login" className="block text-center text-sm text-navy hover:underline">
      ← Retour à la connexion
     </a>
    </form>
   </div>
  </div>
 )
}
