import Background from '@/components/Background';
import Boot from '@/components/Boot';
import Intro from '@/components/Intro';
import Nav from '@/components/Nav';
import { StoryHero, StoryMid, StoryEnd } from '@/components/Story';
import { CodeBox, Faq, Footer, Pricing, Reviews } from '@/components/Sections';

export default function Page() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-black">
        Skip to content
      </a>
      <Intro />
      <Background />
      <Boot />
      <Nav />
      <main id="main">
        <StoryHero />
        <Pricing />
        <StoryMid />
        <Reviews />
        <CodeBox />
        <Faq />
        <StoryEnd />
      </main>
      <Footer />
    </>
  );
}
