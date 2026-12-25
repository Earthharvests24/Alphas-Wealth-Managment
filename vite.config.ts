import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // NEXT_PUBLIC_SUPABASE_* are the names Supabase's Vercel integration fills in.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_SUPABASE_'],
})
