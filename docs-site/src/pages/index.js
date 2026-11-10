import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import styles from './index.module.css';

const SECTIONS = [
  { title: 'Start with an idea', text: 'Describe what you want to build. The AI Project Creator proposes a board and parts that work together.', to: '/guide/ai-project-creator' },
  { title: 'Wire the circuit', text: 'Draw it on a breadboard; every wire is checked against each part’s datasheet limits.', to: '/guide/circuit' },
  { title: 'Write and run the code', text: 'Edit the sketch, compile it, and run it in the simulator before touching hardware.', to: '/guide/code' },
  { title: 'Build an enclosure', text: 'Design a case around the real parts and export it for 3D printing.', to: '/guide/enclosure' },
];

export default function Home() {
  return (
    <Layout title="Documentation" description="How to use Ardiground, and how it is built.">
      <main className={styles.page}>
        <section className={styles.hero}>
          <img src="/img/project-file.svg" alt="" width="88" height="104" className={styles.icon} />
          <div>
            <h1 className={styles.title}>Ardiground docs</h1>
            <p className={styles.lead}>From an electronics idea to working code, circuit, simulation and enclosure, in one workspace.</p>
            <div className={styles.actions}>
              <Link className="button button--primary button--lg" to="/guide">Read the user guide</Link>
              <Link className="button button--secondary button--lg" to="/developers/ARCHITECTURE">For developers</Link>
            </div>
          </div>
        </section>

        <section className={styles.grid} aria-label="Guide sections">
          {SECTIONS.map((s) => (
            <Link key={s.to} to={s.to} className={styles.card}>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </Link>
          ))}
        </section>
      </main>
    </Layout>
  );
}
