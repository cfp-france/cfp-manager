'use server'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'

export async function logout() {
 const s = createClient()
 await s.auth.signOut()
 redirect('/login')
}

/**
 * Admin : envoie un email de réinitialisation de mot de passe à un formateur.
 * L'email contient un lien qui redirige vers /update-password.
 */
export async function sendPasswordResetToTrainer(formData: FormData) {
 const s = createClient()
 const email = (formData.get('email') as string)?.trim()
 const returnTo = (formData.get('return_to') as string) || '/trainers'
 if (!email) return redirect(returnTo + '?error=' + encodeURIComponent('Email manquant.'))

 // Utiliser l'URL publique pour le redirect, pas celle du serveur
 const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
   || process.env.NEXT_PUBLIC_VERCEL_URL
   || 'https://cfp-manager-three.vercel.app'
 const redirectTo = siteUrl.startsWith('http') ? `${siteUrl}/update-password` : `https://${siteUrl}/update-password`

 const { error } = await s.auth.resetPasswordForEmail(email, { redirectTo })
 if (error) return redirect(returnTo + '?error=' + encodeURIComponent(error.message))
 revalidatePath(returnTo)
 redirect(returnTo + '?toast=' + encodeURIComponent(`Email de réinitialisation envoyé à ${email}.`))
}
