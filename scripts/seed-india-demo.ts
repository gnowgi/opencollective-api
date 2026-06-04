/* eslint-disable no-console */
/**
 * India Collective — feasibility demo seed (rich ecosystem).
 *
 * Builds an explorable, auditor-friendly dataset that shows the full flow of the
 * platform end to end, all in INR through (mocked) Indian payment rails:
 *
 *   • An AGENCY that runs the platform, whose OWN hosting + maintenance costs are
 *     published transparently and covered by cost-matching contributions from the
 *     fiscal hosts and collectives (so the platform is not a liability).
 *   • Three FISCAL HOSTS (registered non-profits) across different causes.
 *   • Six COLLECTIVES (community groups) hosted under them.
 *   • ~10 individual CONTRIBUTORS + one CSR company.
 *   • A realistic, dated mix of movements on every ledger:
 *       – cash contributions via the mock UPI provider (razorpay/upi)
 *       – in-kind donations (goods) and volunteer time (Approach A: ADDED_FUNDS
 *         with a notional INR value + inKind descriptor)
 *       – EXPENSES (money out): supplies, facilitator pay, venue rent, etc.
 *
 * Auditors can log in as ANY demo account: enter its email on the sign-in page
 * and open the magic-link/PIN email in Mailpit (http://localhost:1080).
 *
 * Idempotent: all demo users share the `@india-demo.test` email domain and all
 * accounts use fixed slugs; everything is hard-deleted + recreated each run.
 *
 * Run:  npx babel-node --extensions .js,.ts ./scripts/seed-india-demo.ts
 */
import { Op } from 'sequelize';

import { CollectiveType } from '../server/constants/collectives';
import MemberRoles from '../server/constants/roles';
import { executeOrder } from '../server/lib/payments';
import { createTransactionsForManuallyPaidExpense } from '../server/lib/transactions';
import models, { sequelize } from '../server/models';
import { fakeExpense } from '../test/test-helpers/fake-data';

const DEMO_EMAIL_DOMAIN = 'india-demo.test';
const RUPEES = (n: number) => Math.round(n * 100); // money is stored in paise
const D = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

// ---------------------------------------------------------------------------
// Ecosystem definition (data-driven)
// ---------------------------------------------------------------------------

const PLATFORM = {
  slug: 'india-collective',
  name: 'India Collective (Platform)',
  description:
    'The agency that runs this transparent community-funding platform. Our own hosting and maintenance costs are public and covered by cost-matching contributions from hosts and collectives.',
};

const HOSTS = [
  {
    slug: 'navodaya',
    name: 'Navodaya',
    description: 'Education-focused fiscal host pooling community resources transparently — within India.',
    collectives: [
      {
        slug: 'adult-literacy-club',
        name: 'Adult Literacy Club',
        description: 'Helping adults in the neighbourhood learn to read and write.',
        tags: ['education', 'literacy'],
      },
      {
        slug: 'girls-coding-circle',
        name: 'Girls Coding Circle',
        description: 'A weekend coding club for girls from local government schools.',
        tags: ['education', 'technology'],
      },
    ],
  },
  {
    slug: 'sahyog-foundation',
    name: 'Sahyog Foundation',
    description: 'Health & community-welfare fiscal host for grassroots groups.',
    collectives: [
      {
        slug: 'community-clinic-fund',
        name: 'Community Clinic Fund',
        description: 'Keeps a free weekend clinic stocked with basic medicines.',
        tags: ['health'],
      },
      {
        slug: 'blood-donors-network',
        name: 'Blood Donors Network',
        description: 'Volunteer-run blood donation drives for the district hospital.',
        tags: ['health', 'volunteering'],
      },
    ],
  },
  {
    slug: 'hariyali-trust',
    name: 'Hariyali Trust',
    description: 'Environment & urban-commons fiscal host.',
    collectives: [
      {
        slug: 'lake-cleanup-crew',
        name: 'Lake Cleanup Crew',
        description: 'Restoring and maintaining the neighbourhood lake.',
        tags: ['environment'],
      },
      {
        slug: 'urban-tree-project',
        name: 'Urban Tree Project',
        description: 'Planting and caring for native trees along city roads.',
        tags: ['environment'],
      },
    ],
  },
];

// Individual contributors (slug == email local-part)
const PEOPLE = [
  'Priya Sharma',
  'Anand Rao',
  'Meera Iyer',
  'Vikram Nair',
  'Lakshmi Menon',
  'Arjun Patel',
  'Fatima Khan',
  'Rahul Verma',
  'Sneha Reddy',
  'Kabir Singh',
];

// Per-collective stories: cash donations, in-kind, volunteer time and expenses.
// `who` indexes into PEOPLE. Amounts are in rupees.
const STORIES: Record<
  string,
  {
    donations: { who: number; amount: number; date: string; desc: string }[];
    inkind: { who: number; amount: number; date: string; desc: string; inKind: Record<string, unknown> }[];
    expenses: { who: number; amount: number; date: string; desc: string; tags: string[] }[];
  }
> = {
  'adult-literacy-club': {
    donations: [
      { who: 0, amount: 1000, date: '2026-01-12', desc: 'Contribution via UPI' },
      { who: 3, amount: 2500, date: '2026-02-09', desc: 'Contribution via UPI' },
      { who: 6, amount: 500, date: '2026-03-15', desc: 'Contribution via UPI' },
      { who: 8, amount: 3000, date: '2026-04-22', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 1,
        amount: 3600,
        date: '2026-02-18',
        desc: 'In-kind donation: 12 adult-literacy primers',
        inKind: {
          category: 'goods',
          item: 'Adult-literacy primers',
          quantity: 12,
          unit: 'books',
          valuation: 'notional',
        },
      },
      {
        who: 2,
        amount: 2000,
        date: '2026-03-20',
        desc: 'Volunteer time: 10 teaching hours',
        inKind: { category: 'time', activity: 'Teaching sessions', quantity: 10, unit: 'hours', valuation: 'notional' },
      },
    ],
    expenses: [
      { who: 4, amount: 2500, date: '2026-03-02', desc: 'Printing of practice workbooks', tags: ['supplies'] },
      { who: 5, amount: 1500, date: '2026-04-28', desc: 'Honorarium for guest facilitator', tags: ['facilitator'] },
    ],
  },
  'girls-coding-circle': {
    donations: [
      { who: 5, amount: 5000, date: '2026-01-28', desc: 'Contribution via UPI' },
      { who: 9, amount: 1500, date: '2026-03-06', desc: 'Contribution via UPI' },
      { who: 2, amount: 800, date: '2026-04-11', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 3,
        amount: 8000,
        date: '2026-02-14',
        desc: 'In-kind donation: 2 refurbished laptops',
        inKind: { category: 'goods', item: 'Refurbished laptops', quantity: 2, unit: 'laptops', valuation: 'notional' },
      },
    ],
    expenses: [
      { who: 7, amount: 1200, date: '2026-03-18', desc: 'Snacks & refreshments for workshops', tags: ['venue'] },
      { who: 4, amount: 3000, date: '2026-05-01', desc: 'Internet dongle and data recharge', tags: ['supplies'] },
    ],
  },
  'community-clinic-fund': {
    donations: [
      { who: 4, amount: 10000, date: '2026-01-20', desc: 'Contribution via UPI' },
      { who: 1, amount: 2000, date: '2026-02-25', desc: 'Contribution via UPI' },
      { who: 7, amount: 1500, date: '2026-04-05', desc: 'Contribution via UPI' },
      { who: 0, amount: 2500, date: '2026-05-10', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 8,
        amount: 4000,
        date: '2026-03-12',
        desc: 'In-kind donation: first-aid supplies',
        inKind: { category: 'goods', item: 'First-aid kits', quantity: 20, unit: 'kits', valuation: 'notional' },
      },
    ],
    expenses: [
      { who: 5, amount: 6000, date: '2026-02-28', desc: 'Restocking basic medicines', tags: ['medical'] },
      { who: 6, amount: 2000, date: '2026-04-15', desc: 'Honorarium for visiting doctor', tags: ['facilitator'] },
    ],
  },
  'blood-donors-network': {
    donations: [
      { who: 2, amount: 1000, date: '2026-02-02', desc: 'Contribution via UPI' },
      { who: 9, amount: 1000, date: '2026-03-22', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 6,
        amount: 1500,
        date: '2026-03-01',
        desc: 'Volunteer time: 8 hours organising a camp',
        inKind: { category: 'time', activity: 'Camp organising', quantity: 8, unit: 'hours', valuation: 'notional' },
      },
    ],
    expenses: [
      { who: 3, amount: 1800, date: '2026-03-25', desc: 'Banners and refreshments for donation camp', tags: ['venue'] },
    ],
  },
  'lake-cleanup-crew': {
    donations: [
      { who: 8, amount: 3000, date: '2026-01-15', desc: 'Contribution via UPI' },
      { who: 5, amount: 2000, date: '2026-02-19', desc: 'Contribution via UPI' },
      { who: 1, amount: 1200, date: '2026-04-08', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 4,
        amount: 2500,
        date: '2026-02-10',
        desc: 'Volunteer time: 12 hours of shoreline cleanup',
        inKind: { category: 'time', activity: 'Shoreline cleanup', quantity: 12, unit: 'hours', valuation: 'notional' },
      },
    ],
    expenses: [
      { who: 0, amount: 2200, date: '2026-03-09', desc: 'Gloves, bags and tools', tags: ['supplies'] },
      { who: 9, amount: 1000, date: '2026-04-30', desc: 'Tempo hire for waste removal', tags: ['logistics'] },
    ],
  },
  'urban-tree-project': {
    donations: [
      { who: 7, amount: 4000, date: '2026-01-30', desc: 'Contribution via UPI' },
      { who: 3, amount: 1500, date: '2026-03-11', desc: 'Contribution via UPI' },
    ],
    inkind: [
      {
        who: 2,
        amount: 3000,
        date: '2026-02-22',
        desc: 'In-kind donation: 50 native saplings',
        inKind: { category: 'goods', item: 'Native saplings', quantity: 50, unit: 'saplings', valuation: 'notional' },
      },
    ],
    expenses: [{ who: 5, amount: 2800, date: '2026-03-28', desc: 'Tree guards and manure', tags: ['supplies'] }],
  },
};

// CSR company contributor (an Organization, not an individual)
const CSR = { slug: 'techveda-foundation', name: 'TechVeda Foundation (CSR)' };
const CSR_GIFTS = [
  {
    collective: 'girls-coding-circle',
    amount: 25000,
    date: '2026-02-01',
    desc: 'CSR grant for digital-literacy programme',
  },
  { collective: 'community-clinic-fund', amount: 20000, date: '2026-03-05', desc: 'CSR grant for community health' },
];

// Platform sustainability: the agency's own hosting + maintenance costs, and the
// cost-matching contributions from hosts/collectives that cover them.
const PLATFORM_EXPENSES = [
  { amount: 1500, date: '2026-01-31', desc: 'Cloud server hosting — January', tags: ['hosting'] },
  { amount: 1500, date: '2026-02-28', desc: 'Cloud server hosting — February', tags: ['hosting'] },
  { amount: 1500, date: '2026-03-31', desc: 'Cloud server hosting — March', tags: ['hosting'] },
  { amount: 900, date: '2026-02-05', desc: 'Domain, email and backups — annual', tags: ['hosting'] },
  { amount: 9000, date: '2026-03-20', desc: 'Platform maintenance & development — Q1', tags: ['maintenance'] },
];
// host slug -> contribution toward platform costs (cost-share)
const PLATFORM_CONTRIBUTIONS = [
  { from: 'navodaya', amount: 5000, date: '2026-02-10', desc: 'Cost-share toward platform hosting & maintenance' },
  {
    from: 'sahyog-foundation',
    amount: 5000,
    date: '2026-02-12',
    desc: 'Cost-share toward platform hosting & maintenance',
  },
  {
    from: 'hariyali-trust',
    amount: 5000,
    date: '2026-02-15',
    desc: 'Cost-share toward platform hosting & maintenance',
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

async function backdate(date: Date, { orderId, expenseId }: { orderId?: number; expenseId?: number }) {
  if (orderId != null) {
    await sequelize.query(
      'UPDATE "Transactions" SET "createdAt"=:d, "updatedAt"=:d, "clearedAt"=:d WHERE "OrderId"=:id',
      { replacements: { d: date, id: orderId } },
    );
    await sequelize.query('UPDATE "Orders" SET "createdAt"=:d, "updatedAt"=:d, "processedAt"=:d WHERE id=:id', {
      replacements: { d: date, id: orderId },
    });
  }
  if (expenseId != null) {
    await sequelize.query(
      'UPDATE "Transactions" SET "createdAt"=:d, "updatedAt"=:d, "clearedAt"=:d WHERE "ExpenseId"=:id',
      { replacements: { d: date, id: expenseId } },
    );
    await sequelize.query('UPDATE "Expenses" SET "createdAt"=:d, "updatedAt"=:d, "incurredAt"=:d WHERE id=:id', {
      replacements: { d: date, id: expenseId },
    });
  }
}

async function ensureBacker(collective, contributorCollectiveId: number, userId: number) {
  try {
    await collective.findOrAddUserWithRole(
      { id: userId, CollectiveId: contributorCollectiveId },
      MemberRoles.BACKER,
      {},
      { skipActivity: true },
    );
  } catch {
    /* membership best-effort */
  }
}

/** A cash contribution via the mock UPI provider. */
async function contributeUPI(opts: {
  fromCollectiveId: number;
  byUserId: number;
  toCollective;
  amount: number;
  description: string;
  date: Date;
}) {
  const pm = await models.PaymentMethod.create({
    service: 'razorpay',
    type: 'upi',
    name: 'UPI',
    CollectiveId: opts.fromCollectiveId,
    currency: 'INR',
  });
  const order = await models.Order.create({
    CreatedByUserId: opts.byUserId,
    FromCollectiveId: opts.fromCollectiveId,
    CollectiveId: opts.toCollective.id,
    totalAmount: opts.amount,
    currency: 'INR',
    status: 'NEW',
    description: opts.description,
  });
  order.collective = opts.toCollective;
  await order.setPaymentMethod({ uuid: pm.uuid });
  const byUser = await models.User.findByPk(opts.byUserId);
  await executeOrder(byUser, order);
  await ensureBacker(opts.toCollective, opts.fromCollectiveId, opts.byUserId);
  await backdate(opts.date, { orderId: order.id });
}

/** An in-kind / volunteer-time contribution: ADDED_FUNDS + notional value + inKind descriptor. */
async function contributeInKind(opts: {
  host;
  fromCollectiveId: number;
  byUserId: number;
  adminUserId: number;
  toCollective;
  amount: number;
  description: string;
  inKind: Record<string, unknown>;
  date: Date;
}) {
  const hostPm = await opts.host.getOrCreateHostPaymentMethod();
  const order = await models.Order.create({
    CreatedByUserId: opts.adminUserId,
    FromCollectiveId: opts.fromCollectiveId,
    CollectiveId: opts.toCollective.id,
    totalAmount: opts.amount,
    currency: 'INR',
    status: 'NEW',
    description: opts.description,
    processedAt: opts.date,
    platformTipEligible: false,
    data: { inKind: { ...opts.inKind, note: 'Notional value — no money changed hands.' } },
  });
  order.collective = opts.toCollective;
  await order.setPaymentMethod({ uuid: hostPm.uuid });
  const admin = await models.User.findByPk(opts.adminUserId);
  await executeOrder(admin, order, { isAddedFund: true });
  await ensureBacker(opts.toCollective, opts.fromCollectiveId, opts.byUserId);
  await backdate(opts.date, { orderId: order.id });
}

/** A paid expense (money out), with zero processor fee so ledgers reconcile cleanly. */
async function payExpense(opts: {
  collective;
  host;
  payeeUserId: number;
  amount: number;
  description: string;
  tags: string[];
  date: Date;
}) {
  const expense = await fakeExpense({
    status: 'PAID',
    CollectiveId: opts.collective.id,
    UserId: opts.payeeUserId,
    amount: opts.amount,
    currency: 'INR',
    description: opts.description,
    tags: opts.tags,
    incurredAt: opts.date,
    legacyPayoutMethod: 'other',
    items: [{ amount: opts.amount, description: opts.description }],
  });
  await createTransactionsForManuallyPaidExpense(opts.host, expense, 0, opts.amount, { clearedAt: opts.date });
  await backdate(opts.date, { expenseId: expense.id });
}

async function createUser(name: string, slugHint?: string) {
  const slug = slugHint || slugify(name);
  return models.User.createUserWithCollective({ email: `${slug}@${DEMO_EMAIL_DOMAIN}`, name });
}

async function createHostOrg(slug: string, name: string, description: string, adminId: number) {
  const host = await models.Collective.create({
    type: CollectiveType.ORGANIZATION,
    name,
    slug,
    currency: 'INR',
    hasMoneyManagement: true,
    hasHosting: true,
    isActive: true,
    approvedAt: new Date(),
    hostFeePercent: 0,
    CreatedByUserId: adminId,
    LastEditedByUserId: adminId,
    description,
    settings: { apply: true },
  });
  await host.update({ HostCollectiveId: host.id });
  return host;
}

async function createCollective(
  slug: string,
  name: string,
  description: string,
  tags: string[],
  host,
  adminId: number,
) {
  const c = await models.Collective.create({
    type: CollectiveType.COLLECTIVE,
    name,
    slug,
    currency: 'INR',
    HostCollectiveId: host.id,
    isActive: true,
    approvedAt: new Date(),
    hostFeePercent: 0,
    CreatedByUserId: adminId,
    LastEditedByUserId: adminId,
    description,
    tags,
  });
  await models.Member.create({
    CollectiveId: c.id,
    MemberCollectiveId: host.id,
    role: MemberRoles.HOST,
    CreatedByUserId: adminId,
  });
  return c;
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

async function resetDemo() {
  const allSlugs = [
    PLATFORM.slug,
    CSR.slug,
    ...HOSTS.map(h => h.slug),
    ...HOSTS.flatMap(h => h.collectives.map(c => c.slug)),
  ];
  const demoUsers = await models.User.findAll({
    where: { email: { [Op.like]: `%@${DEMO_EMAIL_DOMAIN}` } },
    paranoid: false,
  });
  const named = await models.Collective.findAll({ where: { slug: { [Op.in]: allSlugs } }, paranoid: false });
  const ids = Array.from(new Set([...demoUsers.map(u => u.CollectiveId), ...named.map(c => c.id)].filter(Boolean)));
  if (!ids.length) {
    return;
  }
  const inIds = { [Op.in]: ids };
  const best = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {
      /* ignore */
    }
  };
  // Expenses + their items first (FK), then financial rows.
  const expenses = await models.Expense.findAll({
    where: { [Op.or]: [{ CollectiveId: inIds }, { FromCollectiveId: inIds }] },
    paranoid: false,
  });
  const expenseIds = expenses.map(e => e.id);
  if (expenseIds.length) {
    await best(() => models.ExpenseItem.destroy({ where: { ExpenseId: { [Op.in]: expenseIds } }, force: true }));
  }
  await best(() =>
    models.Transaction.destroy({
      where: { [Op.or]: [{ CollectiveId: inIds }, { FromCollectiveId: inIds }, { HostCollectiveId: inIds }] },
      force: true,
    }),
  );
  await best(() =>
    models.Expense.destroy({ where: { [Op.or]: [{ CollectiveId: inIds }, { FromCollectiveId: inIds }] }, force: true }),
  );
  await best(() =>
    models.Order.destroy({ where: { [Op.or]: [{ CollectiveId: inIds }, { FromCollectiveId: inIds }] }, force: true }),
  );
  await best(() =>
    models.Member.destroy({
      where: { [Op.or]: [{ CollectiveId: inIds }, { MemberCollectiveId: inIds }] },
      force: true,
    }),
  );
  await best(() => models.PayoutMethod.destroy({ where: { CollectiveId: inIds }, force: true }));
  await best(() => models.PaymentMethod.destroy({ where: { CollectiveId: inIds }, force: true }));
  await best(() =>
    models.Activity.destroy({
      where: { [Op.or]: [{ CollectiveId: inIds }, { FromCollectiveId: inIds }] },
      force: true,
    }),
  );
  await best(() => models.Notification.destroy({ where: { CollectiveId: inIds }, force: true }));

  const survivor = await models.User.findOne({
    where: { email: { [Op.notLike]: `%@${DEMO_EMAIL_DOMAIN}` } },
    order: [['id', 'ASC']],
  });
  await models.Collective.update(
    { CreatedByUserId: survivor.id, LastEditedByUserId: survivor.id },
    { where: { id: inIds }, paranoid: false },
  );
  await best(() => models.User.destroy({ where: { id: { [Op.in]: demoUsers.map(u => u.id) } }, force: true }));
  await models.Collective.destroy({ where: { id: inIds }, force: true });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('Resetting any previous demo data…');
  await resetDemo();

  // People
  console.log('Creating people…');
  const people = [];
  for (const name of PEOPLE) {
    people.push(await createUser(name));
  }
  const platformAdmin = await createUser('India Collective Admin', 'admin');

  // CSR company (Organization) + a user to act for it
  const csrUser = await createUser('TechVeda CSR Lead', 'techveda');
  const csr = await models.Collective.create({
    type: CollectiveType.ORGANIZATION,
    name: CSR.name,
    slug: CSR.slug,
    currency: 'INR',
    CreatedByUserId: csrUser.id,
    LastEditedByUserId: csrUser.id,
    description: 'Corporate-social-responsibility arm funding community programmes.',
  });
  await models.Member.create({
    CollectiveId: csr.id,
    MemberCollectiveId: csrUser.CollectiveId,
    role: MemberRoles.ADMIN,
    CreatedByUserId: csrUser.id,
  });

  // Hosts + collectives
  const hostBySlug: Record<string, any> = {};
  const collBySlug: Record<string, any> = {};
  for (const h of HOSTS) {
    console.log(`Creating host @${h.slug}…`);
    const host = await createHostOrg(h.slug, h.name, h.description, platformAdmin.id);
    await models.Member.create({
      CollectiveId: host.id,
      MemberCollectiveId: platformAdmin.CollectiveId,
      role: MemberRoles.ADMIN,
      CreatedByUserId: platformAdmin.id,
    });
    hostBySlug[h.slug] = host;
    for (const c of h.collectives) {
      const coll = await createCollective(c.slug, c.name, c.description, c.tags, host, platformAdmin.id);
      collBySlug[c.slug] = coll;
    }
  }

  // Movements per collective
  for (const h of HOSTS) {
    const host = hostBySlug[h.slug];
    for (const c of h.collectives) {
      const coll = collBySlug[c.slug];
      const story = STORIES[c.slug];
      console.log(`Seeding ${c.name}…`);
      for (const d of story.donations) {
        const u = people[d.who];
        await contributeUPI({
          fromCollectiveId: u.CollectiveId,
          byUserId: u.id,
          toCollective: coll,
          amount: RUPEES(d.amount),
          description: d.desc,
          date: D(d.date),
        });
      }
      for (const k of story.inkind) {
        const u = people[k.who];
        await contributeInKind({
          host,
          fromCollectiveId: u.CollectiveId,
          byUserId: u.id,
          adminUserId: platformAdmin.id,
          toCollective: coll,
          amount: RUPEES(k.amount),
          description: k.desc,
          inKind: k.inKind,
          date: D(k.date),
        });
      }
      for (const e of story.expenses) {
        const u = people[e.who];
        await payExpense({
          collective: coll,
          host,
          payeeUserId: u.id,
          amount: RUPEES(e.amount),
          description: e.desc,
          tags: e.tags,
          date: D(e.date),
        });
      }
    }
  }

  // CSR gifts
  for (const g of CSR_GIFTS) {
    console.log(`CSR gift to ${g.collective}…`);
    await contributeUPI({
      fromCollectiveId: csr.id,
      byUserId: csrUser.id,
      toCollective: collBySlug[g.collective],
      amount: RUPEES(g.amount),
      description: g.desc,
      date: D(g.date),
    });
  }

  // Platform sustainability account
  console.log('Creating platform account + its transparent costs…');
  const platform = await createHostOrg(PLATFORM.slug, PLATFORM.name, PLATFORM.description, platformAdmin.id);
  await models.Member.create({
    CollectiveId: platform.id,
    MemberCollectiveId: platformAdmin.CollectiveId,
    role: MemberRoles.ADMIN,
    CreatedByUserId: platformAdmin.id,
  });
  for (const pc of PLATFORM_CONTRIBUTIONS) {
    const host = hostBySlug[pc.from];
    await contributeUPI({
      fromCollectiveId: host.id,
      byUserId: platformAdmin.id,
      toCollective: platform,
      amount: RUPEES(pc.amount),
      description: pc.desc,
      date: D(pc.date),
    });
  }
  for (const pe of PLATFORM_EXPENSES) {
    await payExpense({
      collective: platform,
      host: platform,
      payeeUserId: platformAdmin.id,
      amount: RUPEES(pe.amount),
      description: pe.desc,
      tags: pe.tags,
      date: D(pe.date),
    });
  }

  // Summary
  console.log('\n════════════════ India Collective — demo ecosystem ════════════════');
  for (const h of HOSTS) {
    console.log(`\nHost: ${h.name}  →  http://localhost:3000/${h.slug}`);
    for (const c of h.collectives) {
      const coll = collBySlug[c.slug];
      const bal = await coll.getBalance();
      console.log(`   • ${c.name.padEnd(22)} balance ${inr(bal).padStart(10)}   http://localhost:3000/${c.slug}`);
    }
  }
  const pBal = await platform.getBalance();
  console.log(`\nPlatform: ${PLATFORM.name}  →  http://localhost:3000/${PLATFORM.slug}`);
  console.log(`   contributions − expenses (net) = ${inr(pBal)}  (cost-recovery; near zero by design)`);
  console.log(
    '\nLog in as any demo account: use its email (…@india-demo.test) and open the link in Mailpit → http://localhost:1080',
  );
  console.log('Demo ready.');

  process.exit(0);
}

main().catch(e => {
  console.error('SEED_ERROR:', e?.message || e);
  console.error(e?.stack);
  process.exit(1);
});
