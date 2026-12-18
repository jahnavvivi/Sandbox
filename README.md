# Sand-Box 
Ephemeral "Detonate-on-Close" Malware & Link Sandbox
The Hook: Instead of opening a sketchy link, PDF, or unfamiliar GitHub repo on your real machine, you paste the URL into your web app. In 3 seconds, it spins up a locked-down, disposable cloud container with a live browser/terminal streamed right to your screen. When you close the tab, the entire cloud environment self-destructs and hands you a forensic report of every network call and file change it attempted.

Why it hits: It feels like building your own miniature Browserling or Any.Run. Every recruiter and engineer immediately gets why it’s useful, and demoing it live is electric.

Partner A (Cloud Isolation & Lifecycle): Builds the on-demand container orchestration (ECS/Fargate or Firecracker/Docker on EC2), strict egress firewall rules, VPC isolation, and a hard TTL reaper that guarantees zero surviving containers.

Partner B (Live Stream & Telemetry Capture): Wires up WebRTC/noVNC browser streaming to the frontend, captures DNS/HTTP/syscall activity inside the sandbox, and generates the post-detonation threat summary.