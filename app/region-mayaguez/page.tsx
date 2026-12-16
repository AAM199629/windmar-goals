import type { Metadata } from 'next'
import RegionMayaguezClient from './RegionMayaguezClient'

export const metadata: Metadata = {
  title: 'Región Mayagüez 2027 — Windmar Goals',
}

export default function RegionMayaguezPage() {
  return <RegionMayaguezClient />
}
