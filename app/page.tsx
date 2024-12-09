import dynamic from 'next/dynamic'

const GenArt = dynamic(() => import('@/components/GenArt'), {
  ssr: false
})

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col">
      <GenArt />
    </main>
  )
}

