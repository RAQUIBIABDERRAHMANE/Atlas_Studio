import type { BlueprintInput, TemplateManifest } from '@webfactory/shared';

/**
 * Curated template marketplace (platform-admin curated, versioned, pinned per website).
 * Each template's `blueprint` is a partial BlueprintInput overlaid onto a new website:
 * project name/slug of the website win; template supplies type, design, pages, modules, schemas.
 */

const compat = { platform: '^1.0.0', frontend: 'nextjs' as const, database: 'postgresql' as const };

function tokens(colors: Record<string, string>, fonts: { heading: string; body: string; google?: string[] }) {
  return {
    colorScheme: 'light' as const,
    colors,
    typography: {
      headingFont: fonts.heading,
      bodyFont: fonts.body,
      googleFonts: fonts.google ?? [],
      baseSize: 16,
      scale: 1.25,
      headingWeight: 700,
      letterSpacingTight: '-0.02em',
    },
    layout: { maxWidth: '72rem', radius: 'md' as const, density: 'comfortable' as const, containerPadded: true },
  };
}

const restaurantTemplate: TemplateManifest = {
  kind: 'template', id: 'restaurant-premium', version: '1.0.0', title: 'Restaurant — Premium Dining', category: 'restaurant', style: 'premium',
  tags: ['restaurant', 'food', 'premium', 'booking', 'menu'],
  description: 'A premium restaurant site with a live menu, reservation booking, customer accounts, contact form and a full admin dashboard for reservations and menu management.',
  docs: 'Suitable for fine-dining, bistros, cafés and bars. Modules: auth, booking, products (menu), notifications, crud. Pages: home (hero, features, menu, booking, testimonials, contact), login. Admin manages reservations, menu categories, dishes and users.',
  preview: { palette: ['#8b3a1f', '#faf7f2', '#1d1a16', '#e8dccb'], typography: 'Playfair Display + Inter', highlights: ['Live menu from database', 'Reservations persisted to PostgreSQL', 'Customer authentication', 'Admin dashboard'] },
  blueprint: {
    project: { type: 'restaurant', tagline: 'Seasonal plates, warm hospitality.', description: 'A premium restaurant with an ever-changing seasonal menu and table reservations.' },
    design: tokens(
      { primary: '#8b3a1f', primaryForeground: '#faf7f2', secondary: '#e8dccb', secondaryForeground: '#1d1a16', accent: '#c9a227', accentForeground: '#1d1a16', background: '#faf7f2', foreground: '#1d1a16', muted: '#f1ebe1', mutedForeground: '#6b6257', card: '#ffffff', cardForeground: '#1d1a16', border: '#e2d9cb', destructive: '#b91c1c', ring: '#8b3a1f' },
      { heading: 'Playfair Display, Georgia, serif', body: 'Inter, system-ui, sans-serif', google: ['Playfair Display', 'Inter'] },
    ),
    pages: [
      {
        path: '/', title: 'Home', description: 'Seasonal dining, reservations and our menu.', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Modern seasonal dining', title: 'A table waiting for you', subtitle: 'Seasonal plates crafted from local produce, served in a warm room built for long evenings.', primaryCtaLabel: 'Reserve a table', primaryCtaHref: '/#reservations', secondaryCtaLabel: 'View the menu', secondaryCtaHref: '/#menu', align: 'center' } },
          { id: 'stats', component: 'StatsBand', props: { items: [{ value: '2012', label: 'Established' }, { value: '4.9', label: 'Guest rating' }, { value: '48', label: 'Seats' }, { value: '7', label: 'Nights a week' }] } },
          { id: 'experience', navLabel: 'Experience', component: 'Features', props: { title: 'Why guests come back', subtitle: 'Everything here is built around the table — the produce, the room, the pace.', items: [{ icon: 'Leaf', title: 'Seasonal produce', description: 'A menu that changes with what the market gives us each week.' }, { icon: 'ChefHat', title: 'Open kitchen', description: 'Watch our chefs work the pass from the chef’s counter.' }, { icon: 'Wine', title: 'Curated cellar', description: 'Small growers and classic regions, poured by the glass or bottle.' }] } },
          { id: 'menu', navLabel: 'Menu', component: 'MenuSection', props: { title: 'The menu', subtitle: 'Updated live from the kitchen. Availability changes nightly.', emptyMessage: 'Our menu is being updated — check back soon.', showPrices: true, columns: '2' } },
          { id: 'reservations', navLabel: 'Reservations', component: 'BookingForm', props: { title: 'Reserve a table', description: 'Bookings are confirmed by our team within the hour during opening times.', minPartySize: 1, maxPartySize: 12, successMessage: 'Thanks! Your reservation request was received — we will confirm it shortly.' } },
          { id: 'testimonials', component: 'Testimonials', props: { title: 'What guests say', items: [{ quote: 'The tasting menu was the best meal we have had all year. Every course had a reason to be there.', name: 'Dana R.', role: 'Local guide', rating: 5 }, { quote: 'Warm service, beautiful room, and a wine list that rewards curiosity.', name: 'Marc L.', role: 'Regular guest', rating: 5 }, { quote: 'We booked for an anniversary and they made it feel effortless.', name: 'Priya S.', role: 'Guest', rating: 5 }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Find us', description: 'Questions about events or large tables? Send us a note.', email: 'hello@example.com', phone: '+1 555 0100', address: '14 Market Street, Your City', hours: 'Tue–Sun · 17:00–23:00 · Closed Monday' } },
        ],
      },
    ],
    components: [{ name: 'Hero', version: '1' }, { name: 'MenuSection', version: '1' }, { name: 'BookingForm', version: '1' }],
    modules: [{ name: 'auth', version: '1' }, { name: 'booking', version: '1' }, { name: 'products', version: '1' }, { name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: true, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Restaurant Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const saasTemplate: TemplateManifest = {
  kind: 'template', id: 'saas-starter', version: '1.0.0', title: 'SaaS — Product Landing', category: 'saas', style: 'clean-tech',
  tags: ['saas', 'landing', 'pricing', 'auth'],
  description: 'A SaaS landing page with pricing tiers, FAQ, testimonials, and customer accounts.',
  docs: 'Modules: auth, notifications, crud. Pages: home, login. Edit pricing in the blueprint; newsletter/contact via notifications.',
  preview: { palette: ['#2563eb', '#ffffff', '#0f172a', '#dbeafe'], typography: 'Inter + Inter', highlights: ['Pricing tiers', 'Feature grid', 'Customer accounts', 'Contact form'] },
  blueprint: {
    project: { type: 'saas', tagline: 'Ship faster with less busywork.', description: 'A product landing page with pricing and accounts.' },
    design: tokens({ primary: '#2563eb', primaryForeground: '#ffffff', secondary: '#dbeafe', secondaryForeground: '#0f172a', accent: '#0ea5e9', accentForeground: '#ffffff', background: '#ffffff', foreground: '#0f172a', muted: '#f1f5f9', mutedForeground: '#475569', card: '#ffffff', cardForeground: '#0f172a', border: '#e2e8f0', destructive: '#dc2626', ring: '#2563eb' }, { heading: 'Inter, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Now in public beta', title: 'The all-in-one workspace for modern teams', subtitle: 'Plan, build and ship without the tab chaos. Start free in under a minute.', primaryCtaLabel: 'Get started', primaryCtaHref: '/login', secondaryCtaLabel: 'See pricing', secondaryCtaHref: '/#pricing' } },
          { id: 'features', component: 'Features', props: { title: 'Everything you need', items: [{ icon: 'Zap', title: 'Fast by default', description: 'Sub-second navigation.' }, { icon: 'ShieldCheck', title: 'Secure', description: 'Role-based access built in.' }, { icon: 'BarChart3', title: 'Insights', description: 'Know what your team shipped.' }] } },
          { id: 'pricing', navLabel: 'Pricing', component: 'Pricing', props: { title: 'Simple pricing', subtitle: 'Start free, upgrade when you grow.', tiers: [{ name: 'Starter', price: '$0', period: 'month', description: 'For individuals', features: ['1 workspace', '3 projects', 'Community support'], ctaLabel: 'Start free', ctaHref: '/login' }, { name: 'Pro', price: '$29', period: 'month', description: 'For growing teams', features: ['Unlimited projects', '10 seats', 'Priority support'], ctaLabel: 'Start trial', ctaHref: '/login', highlighted: true }, { name: 'Enterprise', price: 'Custom', description: 'For organisations', features: ['SSO', 'Dedicated manager', 'SLA'], ctaLabel: 'Contact us', ctaHref: '/#contact' }] } },
          { id: 'testimonials', component: 'Testimonials', props: { title: 'Teams love it', items: [{ quote: 'We cut our planning time in half.', name: 'Alex P.', role: 'Founder' }, { quote: 'Finally a tool the whole team actually opens.', name: 'Sara K.', role: 'COO' }] } },
          { id: 'faq', navLabel: 'FAQ', component: 'FAQ', props: { title: 'Questions', items: [{ question: 'Is there a free plan?', answer: 'Yes, the starter plan is free forever.' }, { question: 'Can I cancel anytime?', answer: 'Yes — cancel from your account settings.' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Talk to us', email: 'sales@example.com' } },
        ],
      },
    ],
    modules: [{ name: 'auth', version: '1' }, { name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: true, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const ecommerceTemplate: TemplateManifest = {
  kind: 'template', id: 'ecommerce-modern', version: '1.0.0', title: 'E-commerce — Modern Shop', category: 'ecommerce', style: 'modern',
  tags: ['ecommerce', 'shop', 'products', 'orders'],
  description: 'A shop with live product grid, product/admin management and customer accounts.',
  docs: 'Modules: auth, products, customers, orders, notifications, crud. Admin manages products, categories, customers and orders.',
  preview: { palette: ['#0f766e', '#ffffff', '#111827', '#ccfbf1'], typography: 'DM Sans + Inter', highlights: ['Product catalog', 'Orders', 'Customers', 'Admin CRUD'] },
  blueprint: {
    project: { type: 'ecommerce', tagline: 'Considered goods for everyday use.', description: 'An online shop.' },
    design: tokens({ primary: '#0f766e', primaryForeground: '#ffffff', secondary: '#ccfbf1', secondaryForeground: '#0f172a', accent: '#f59e0b', accentForeground: '#111827', background: '#ffffff', foreground: '#111827', muted: '#f3f4f6', mutedForeground: '#6b7280', card: '#ffffff', cardForeground: '#111827', border: '#e5e7eb', destructive: '#dc2626', ring: '#0f766e' }, { heading: 'DM Sans, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['DM Sans', 'Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'New season', title: 'Good things, made to last', subtitle: 'Small-batch products chosen for quality and longevity.', primaryCtaLabel: 'Shop now', primaryCtaHref: '/#shop' } },
          { id: 'shop', navLabel: 'Shop', component: 'ProductGrid', props: { title: 'Shop', subtitle: 'Our current collection.', variant: 'grid' } },
          { id: 'features', component: 'Features', props: { title: 'Why shop with us', items: [{ icon: 'Truck', title: 'Fast shipping', description: 'Dispatched within 24 hours.' }, { icon: 'RotateCcw', title: 'Easy returns', description: '30-day returns.' }, { icon: 'ShieldCheck', title: 'Secure checkout', description: 'Encrypted payments.' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Need help?', email: 'support@example.com' } },
        ],
      },
    ],
    modules: [{ name: 'auth', version: '1' }, { name: 'products', version: '1' }, { name: 'customers', version: '1' }, { name: 'orders', version: '1' }, { name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: true, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Shop Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const portfolioTemplate: TemplateManifest = {
  kind: 'template', id: 'portfolio-minimal', version: '1.0.0', title: 'Portfolio — Minimal', category: 'portfolio', style: 'minimal',
  tags: ['portfolio', 'personal', 'minimal'],
  description: 'A focused personal portfolio with intro, selected work features and contact.',
  docs: 'No database modules required. Contact form stored when notifications module is added.',
  preview: { palette: ['#111111', '#ffffff', '#fafafa', '#e5e5e5'], typography: 'Space Grotesk + Inter', highlights: ['Minimal layout', 'Zero-dependency static core'] },
  blueprint: {
    project: { type: 'portfolio', tagline: 'Designer & builder.', description: 'A personal portfolio.' },
    design: tokens({ primary: '#111111', primaryForeground: '#ffffff', secondary: '#f4f4f5', secondaryForeground: '#111111', accent: '#111111', accentForeground: '#ffffff', background: '#ffffff', foreground: '#111111', muted: '#f4f4f5', mutedForeground: '#52525b', card: '#ffffff', cardForeground: '#111111', border: '#e4e4e7', destructive: '#dc2626', ring: '#111111' }, { heading: 'Space Grotesk, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['Space Grotesk', 'Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Portfolio', title: 'I design and build calm, useful software', subtitle: 'Selected work below. Get in touch for collaborations.', primaryCtaLabel: 'Get in touch', primaryCtaHref: '/#contact', align: 'left' } },
          { id: 'work', navLabel: 'Work', component: 'Features', props: { title: 'Selected work', variant: 'plain', items: [{ title: 'Project Atlas', description: 'Design system for a logistics platform.' }, { title: 'Field Notes', description: 'Publishing tool for independent writers.' }, { title: 'Northwind', description: 'Brand and website for a regional airline.' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Contact', email: 'hello@example.com' } },
        ],
      },
    ],
    modules: [{ name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: false, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: false, firstUserIsAdmin: true },
    admin: { enabled: false, path: '/admin', title: 'Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const corporateTemplate: TemplateManifest = {
  kind: 'template', id: 'corporate-professional', version: '1.0.0', title: 'Corporate — Professional', category: 'corporate', style: 'professional',
  tags: ['corporate', 'business', 'services'],
  description: 'A corporate website with services, stats, FAQ and a contact form.',
  docs: 'Modules: auth, notifications, crud. Pages: home, login.',
  preview: { palette: ['#1e3a8a', '#ffffff', '#0f172a', '#e0e7ff'], typography: 'Inter + Inter', highlights: ['Service overview', 'FAQ', 'Contact'] },
  blueprint: {
    project: { type: 'corporate', tagline: 'Strategy, engineering and design.', description: 'A corporate presence.' },
    design: tokens({ primary: '#1e3a8a', primaryForeground: '#ffffff', secondary: '#e0e7ff', secondaryForeground: '#0f172a', accent: '#0f172a', accentForeground: '#ffffff', background: '#ffffff', foreground: '#0f172a', muted: '#f1f5f9', mutedForeground: '#475569', card: '#ffffff', cardForeground: '#0f172a', border: '#e2e8f0', destructive: '#dc2626', ring: '#1e3a8a' }, { heading: 'Inter, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { title: 'Partners in growth and transformation', subtitle: 'We help ambitious organisations modernise, scale and deliver.', primaryCtaLabel: 'Work with us', primaryCtaHref: '/#contact', align: 'left' } },
          { id: 'stats', component: 'StatsBand', props: { items: [{ value: '25+', label: 'Years' }, { value: '400', label: 'Clients' }, { value: '1,200', label: 'Projects' }, { value: '32', label: 'Countries' }] } },
          { id: 'services', navLabel: 'Services', component: 'Features', props: { title: 'What we do', items: [{ icon: 'Briefcase', title: 'Strategy', description: 'Roadmaps that work.' }, { icon: 'Code', title: 'Engineering', description: 'Robust, secure systems.' }, { icon: 'Palette', title: 'Design', description: 'Products people love.' }] } },
          { id: 'faq', navLabel: 'FAQ', component: 'FAQ', props: { title: 'FAQ', items: [{ question: 'How do engagements start?', answer: 'With a short discovery call and a written proposal.' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Contact us', email: 'info@example.com', phone: '+1 555 0101' } },
        ],
      },
    ],
    modules: [{ name: 'auth', version: '1' }, { name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: false, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const hotelTemplate: TemplateManifest = {
  kind: 'template', id: 'hotel-boutique', version: '1.0.0', title: 'Hotel — Boutique Stay', category: 'hotel', style: 'elegant',
  tags: ['hotel', 'booking', 'rooms', 'hospitality'],
  description: 'A boutique hotel site with rooms, booking requests and guest accounts.',
  docs: 'Modules: auth, booking, notifications, crud. Uses the booking module for room reservations.',
  preview: { palette: ['#6d4c41', '#fdfaf6', '#2b211c', '#e9dccf'], typography: 'Cormorant Garamond + Inter', highlights: ['Booking requests', 'Guest accounts', 'Admin reservations'] },
  blueprint: {
    project: { type: 'hotel', tagline: 'A quiet escape in the old town.', description: 'A boutique hotel.' },
    design: tokens({ primary: '#6d4c41', primaryForeground: '#fdfaf6', secondary: '#e9dccf', secondaryForeground: '#2b211c', accent: '#b08d57', accentForeground: '#2b211c', background: '#fdfaf6', foreground: '#2b211c', muted: '#f3ece4', mutedForeground: '#6b5d52', card: '#ffffff', cardForeground: '#2b211c', border: '#e2d5c6', destructive: '#b91c1c', ring: '#6d4c41' }, { heading: 'Cormorant Garamond, Georgia, serif', body: 'Inter, system-ui, sans-serif', google: ['Cormorant Garamond', 'Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Boutique hotel', title: 'Your room is ready', subtitle: 'Twelve rooms, a courtyard garden and breakfast until noon.', primaryCtaLabel: 'Book a room', primaryCtaHref: '/#reservations' } },
          { id: 'rooms', navLabel: 'Rooms', component: 'Features', props: { title: 'Rooms', items: [{ icon: 'BedDouble', title: 'Classic', description: 'Garden view, queen bed.' }, { icon: 'Star', title: 'Deluxe', description: 'Terrace, king bed.' }, { icon: 'Crown', title: 'Suite', description: 'Separate lounge, bathtub.' }] } },
          { id: 'reservations', navLabel: 'Reservations', component: 'BookingForm', props: { title: 'Reserve your stay', description: 'Tell us your dates and party size and we will confirm availability.', minPartySize: 1, maxPartySize: 8, successMessage: 'Thank you! We will confirm your room shortly.' } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Getting here', email: 'stay@example.com', phone: '+1 555 0102', address: '2 Old Town Square' } },
        ],
      },
    ],
    modules: [{ name: 'auth', version: '1' }, { name: 'booking', version: '1' }, { name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: true, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Hotel Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const agencyTemplate: TemplateManifest = {
  kind: 'template', id: 'agency-creative', version: '1.0.0', title: 'Agency — Creative Studio', category: 'agency', style: 'bold',
  tags: ['agency', 'studio', 'creative'],
  description: 'A creative agency site with services, testimonials and a contact form.',
  docs: 'Modules: auth, notifications, crud.',
  preview: { palette: ['#7c3aed', '#ffffff', '#1e1b4b', '#ede9fe'], typography: 'Sora + Inter', highlights: ['Bold hero', 'Service cards', 'Testimonials'] },
  blueprint: {
    project: { type: 'agency', tagline: 'Brands, products, campaigns.', description: 'A creative agency.' },
    design: tokens({ primary: '#7c3aed', primaryForeground: '#ffffff', secondary: '#ede9fe', secondaryForeground: '#1e1b4b', accent: '#f97316', accentForeground: '#1e1b4b', background: '#ffffff', foreground: '#1e1b4b', muted: '#f5f3ff', mutedForeground: '#5b5584', card: '#ffffff', cardForeground: '#1e1b4b', border: '#e4e0f5', destructive: '#dc2626', ring: '#7c3aed' }, { heading: 'Sora, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['Sora', 'Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Creative studio', title: 'We make brands impossible to ignore', subtitle: 'Strategy, identity and digital products for companies on the move.', primaryCtaLabel: 'Start a project', primaryCtaHref: '/#contact' } },
          { id: 'services', navLabel: 'Services', component: 'Features', props: { title: 'Services', items: [{ icon: 'PenTool', title: 'Brand identity', description: 'Logos, systems and voice.' }, { icon: 'Monitor', title: 'Web design', description: 'Sites that convert.' }, { icon: 'Megaphone', title: 'Campaigns', description: 'Launch and grow.' }] } },
          { id: 'testimonials', component: 'Testimonials', props: { title: 'Clients', items: [{ quote: 'They understood our brand better than we did.', name: 'Olivia T.', role: 'CMO' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Let’s talk', email: 'hello@example.com' } },
        ],
      },
    ],
    modules: [{ name: 'notifications', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: false, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: false, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Studio Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const blogTemplate: TemplateManifest = {
  kind: 'template', id: 'blog-editorial', version: '1.0.0', title: 'Blog — Editorial', category: 'blog', style: 'editorial',
  tags: ['blog', 'cms', 'writing'],
  description: 'A publishing site with CMS posts and admin authoring.',
  docs: 'Modules: auth, cms, crud.',
  preview: { palette: ['#9a3412', '#fffbf5', '#1c1917', '#fde9d9'], typography: 'Newsreader + Inter', highlights: ['Posts from CMS', 'Admin authoring'] },
  blueprint: {
    project: { type: 'blog', tagline: 'Notes on craft and software.', description: 'An editorial blog.' },
    design: tokens({ primary: '#9a3412', primaryForeground: '#fffbf5', secondary: '#fde9d9', secondaryForeground: '#1c1917', accent: '#1c1917', accentForeground: '#fffbf5', background: '#fffbf5', foreground: '#1c1917', muted: '#fdf3e7', mutedForeground: '#6b5f56', card: '#ffffff', cardForeground: '#1c1917', border: '#eaddcf', destructive: '#b91c1c', ring: '#9a3412' }, { heading: 'Newsreader, Georgia, serif', body: 'Inter, system-ui, sans-serif', google: ['Newsreader', 'Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { align: 'left', title: 'Writing about software that lasts', subtitle: 'Essays on engineering, design and the craft of building.', primaryCtaLabel: 'Sign in', primaryCtaHref: '/login' } },
          { id: 'features', component: 'Features', props: { variant: 'plain', title: 'Topics', items: [{ icon: 'Code', title: 'Engineering', description: 'Architecture and practice.' }, { icon: 'Feather', title: 'Design', description: 'Interfaces and typography.' }, { icon: 'BookOpen', title: 'Notes', description: 'Short observations.' }] } },
        ],
      },
    ],
    modules: [{ name: 'auth', version: '1' }, { name: 'cms', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: true, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: false, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Blog Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

const realEstateTemplate: TemplateManifest = {
  kind: 'template', id: 'realestate-listings', version: '1.0.0', title: 'Real Estate — Listings', category: 'realestate', style: 'trustworthy',
  tags: ['realestate', 'listings', 'property'],
  description: 'A real-estate agency site with property listings, inquiry form and admin.',
  docs: 'Modules: auth, notifications, crud (listings stored as products).',
  preview: { palette: ['#14532d', '#ffffff', '#0c1a12', '#dcfce7'], typography: 'Inter + Inter', highlights: ['Property grid', 'Inquiry form', 'Admin management'] },
  blueprint: {
    project: { type: 'realestate', tagline: 'Homes with a story.', description: 'A real-estate agency.' },
    design: tokens({ primary: '#14532d', primaryForeground: '#ffffff', secondary: '#dcfce7', secondaryForeground: '#0c1a12', accent: '#ca8a04', accentForeground: '#0c1a12', background: '#ffffff', foreground: '#0c1a12', muted: '#f0fdf4', mutedForeground: '#3f5a4a', card: '#ffffff', cardForeground: '#0c1a12', border: '#d8e8dc', destructive: '#dc2626', ring: '#14532d' }, { heading: 'Inter, system-ui, sans-serif', body: 'Inter, system-ui, sans-serif', google: ['Inter'] }),
    pages: [
      {
        path: '/', title: 'Home', description: '', auth: 'public',
        sections: [
          { id: 'hero', component: 'Hero', props: { eyebrow: 'Local experts', title: 'Find a place to call home', subtitle: 'Curated listings and honest advice from people who live here.', primaryCtaLabel: 'Browse homes', primaryCtaHref: '/#listings' } },
          { id: 'listings', navLabel: 'Listings', component: 'ProductGrid', props: { title: 'Featured homes', subtitle: 'A selection of current listings.', variant: 'grid' } },
          { id: 'why', component: 'Features', props: { title: 'Why work with us', items: [{ icon: 'Home', title: 'Local knowledge', description: 'We know every street.' }, { icon: 'Handshake', title: 'No pressure', description: 'Advice, not sales.' }, { icon: 'FileCheck', title: 'Clear process', description: 'No surprises at closing.' }] } },
          { id: 'contact', navLabel: 'Contact', component: 'ContactSection', props: { title: 'Talk to an agent', email: 'homes@example.com', phone: '+1 555 0103' } },
        ],
      },
    ],
    modules: [{ name: 'notifications', version: '1' }, { name: 'products', version: '1' }, { name: 'crud', version: '1' }],
    auth: { enabled: false, roles: ['admin', 'editor', 'member', 'viewer'], selfRegistration: false, firstUserIsAdmin: true },
    admin: { enabled: true, path: '/admin', title: 'Listings Admin', navigation: [], resources: [], widgets: [] },
  },
  compatibility: compat,
};

export const TEMPLATES: TemplateManifest[] = [
  restaurantTemplate, saasTemplate, ecommerceTemplate, portfolioTemplate, corporateTemplate,
  hotelTemplate, agencyTemplate, blogTemplate, realEstateTemplate,
];

export const TEMPLATE_CATEGORIES: string[] = [...new Set(TEMPLATES.map((t) => t.category))];

export function getTemplate(id: string): TemplateManifest | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

export interface TemplateSearchQuery {
  query?: string;
  category?: string;
  tags?: string[];
}

export function searchTemplates(q: TemplateSearchQuery = {}): TemplateManifest[] {
  const text = q.query?.trim().toLowerCase();
  const tags = (q.tags ?? []).map((t) => t.toLowerCase());
  return TEMPLATES.filter((t) => {
    if (q.category && t.category !== q.category) return false;
    if (tags.length && !tags.every((tag) => t.tags.includes(tag))) return false;
    if (text) {
      const hay = `${t.id} ${t.title} ${t.description} ${t.category} ${t.style} ${t.tags.join(' ')} ${t.docs}`.toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
}

/** Overlay template blueprint defaults onto a new website input (website name/slug win). */
export function applyTemplate(template: TemplateManifest, overrides: Partial<BlueprintInput> & { name?: string; slug?: string }): BlueprintInput {
  const tpl = template.blueprint as Partial<BlueprintInput>;
  const base: BlueprintInput = {
    schemaVersion: '1.0',
    project: {
      name: overrides.name ?? template.title,
      slug: overrides.slug ?? slugFrom(template.id),
      type: (tpl.project?.type ?? 'other') as BlueprintInput['project']['type'],
      tagline: tpl.project?.tagline ?? '',
      description: tpl.project?.description ?? '',
      metadata: {},
    },
    design: tpl.design,
    pages: tpl.pages ?? [],
    components: tpl.components ?? [],
    modules: tpl.modules ?? [],
    database: tpl.database ?? { engine: 'postgresql', packages: [], entities: [] },
    auth: tpl.auth,
    admin: tpl.admin,
    integrations: tpl.integrations ?? [],
    environment: tpl.environment ?? [],
    deployment: tpl.deployment,
    domain: tpl.domain,
  };
  const { name: _n, slug: _s, ...rest } = overrides as Partial<BlueprintInput> & { name?: string; slug?: string };
  return {
    ...base,
    ...rest,
    project: { ...base.project!, ...(overrides.project ?? {}), name: overrides.name ?? overrides.project?.name ?? base.project!.name, slug: overrides.slug ?? overrides.project?.slug ?? base.project!.slug },
    design: overrides.design ? { ...base.design, ...overrides.design } : base.design,
    pages: overrides.pages ?? base.pages,
    modules: overrides.modules ?? base.modules,
    auth: overrides.auth ? { ...base.auth, ...overrides.auth } : base.auth,
    admin: overrides.admin ? { ...base.admin, ...overrides.admin } : base.admin,
  } as BlueprintInput;
}

function slugFrom(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Validate every template blueprint resolves cleanly (used by tests and marketplace curation). */
export function validateTemplateRegistry(): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const t of TEMPLATES) {
    if (ids.has(t.id)) problems.push(`Duplicate template id '${t.id}'`);
    ids.add(t.id);
    if (!t.blueprint || !t.description || !t.docs) problems.push(`Template '${t.id}' is missing required fields`);
  }
  return problems;
}
