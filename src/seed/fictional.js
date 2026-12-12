/**
 * FICTIONAL seed data — clearly labelled, never real company or customer data.
 *
 * Used by `npm run seed`. Safety rules (enforced in seed/run.js):
 *   1. refuses to run when NODE_ENV=production
 *   2. refuses to run if the database already contains ANY real users,
 *      unless FICTIONAL_SEED_FORCE=true is explicitly set
 *   3. every phone number is a placeholder and every email uses example.invalid
 */
import { ObjectId } from 'mongodb';

export const FICTIONAL_MARKER = 'FICTIONAL-SEED';

const id = () => new ObjectId();
const daysFromNow = offset => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

export function buildFictionalSeed() {
  const managerId = id();
  const engineerId = id();
  const supervisorId = id();
  const accountantId = id();

  const users = [
    { _id: managerId, name: 'Fictional Manager', email: 'manager@example.invalid', role: 'manager', phone: null },
    { _id: engineerId, name: 'Fictional Engineer', email: 'engineer@example.invalid', role: 'engineer', phone: null },
    { _id: supervisorId, name: 'Fictional Supervisor', email: 'supervisor@example.invalid', role: 'supervisor', phone: null },
    { _id: accountantId, name: 'Fictional Accountant', email: 'accountant@example.invalid', role: 'accountant', phone: null }
  ];

  const customerA = id();
  const customerB = id();
  const customers = [
    {
      _id: customerA,
      name: 'Fictional Customer A',
      phone: '0000000000',
      email: 'customer-a@example.invalid',
      city: 'Example City',
      status: 'active',
      source: 'website',
      notes: 'Fictional record created by the demo seed.'
    },
    {
      _id: customerB,
      name: 'Fictional Customer B',
      phone: '0000000000',
      email: 'customer-b@example.invalid',
      city: 'Example City',
      status: 'prospect',
      source: 'referral',
      notes: 'Fictional record created by the demo seed.'
    }
  ];

  const projectA = id();
  const projectB = id();
  const projects = [
    {
      _id: projectA,
      code: 'DEMO-001',
      name: 'Fictional Courtyard Home',
      customerId: customerA,
      type: 'residential',
      status: 'in_progress',
      location: 'Example City',
      description: 'Fictional project for interface demonstration only.',
      plotAreaSqft: 2400,
      builtUpAreaSqft: 3200,
      floors: 2,
      startDate: daysFromNow(-120),
      targetCompletionDate: daysFromNow(240),
      contractValuePaise: 8_500_000_00
    },
    {
      _id: projectB,
      code: 'DEMO-002',
      name: 'Fictional Terrace House',
      customerId: customerB,
      type: 'residential',
      status: 'design',
      location: 'Example City',
      description: 'Fictional design-stage project for demonstration only.',
      plotAreaSqft: 1800,
      builtUpAreaSqft: 2400,
      floors: 2,
      startDate: daysFromNow(-20),
      targetCompletionDate: daysFromNow(400),
      contractValuePaise: 6_200_000_00
    }
  ];

  const assignments = [
    { projectId: projectA, userId: engineerId, role: 'engineer' },
    { projectId: projectA, userId: supervisorId, role: 'supervisor' },
    { projectId: projectB, userId: engineerId, role: 'engineer' },
    { projectId: projectB, userId: accountantId, role: 'accountant' }
  ].map(row => ({ ...row, _id: id(), userName: users.find(user => String(user._id) === String(row.userId))?.name || null }));

  const stages = [
    ['Fictional Foundation', 1, 'completed', 100, -110, -60],
    ['Fictional RCC structure', 2, 'in_progress', 55, -55, 20],
    ['Fictional Finishing', 3, 'not_started', 0, 30, 180]
  ].map(([name, order, status, progress, start, end]) => ({
    _id: id(),
    projectId: projectA,
    name,
    order,
    status,
    progress,
    plannedStart: daysFromNow(start),
    plannedEnd: daysFromNow(end)
  }));

  const materialCement = id();
  const materialSteel = id();
  const materials = [
    { _id: materialCement, name: 'Example Cement', category: 'Binder', brand: 'Example brand', unit: 'Bags', indicativeRatePaise: 380_00, status: 'active', notes: 'Fictional rate for demonstration only.' },
    { _id: materialSteel, name: 'Example Steel', category: 'Reinforcement', brand: 'Example brand', unit: 'kg', indicativeRatePaise: 65_00, status: 'active', notes: 'Fictional rate for demonstration only.' }
  ];

  const planCement = id();
  const materialPlans = [
    { _id: planCement, projectId: projectA, materialId: materialCement, plannedQuantity: 500, projectRatePaise: 380_00 },
    { _id: id(), projectId: projectA, materialId: materialSteel, plannedQuantity: 2000, projectRatePaise: 65_00 }
  ];

  const materialSupplies = [
    { projectId: projectA, materialId: materialCement, materialPlanId: planCement, kind: 'delivery', quantity: 340, date: daysFromNow(-30), supplier: 'Example Supplier', ratePaise: 380_00 },
    { projectId: projectA, materialId: materialCement, materialPlanId: planCement, kind: 'return', quantity: 20, date: daysFromNow(-28), supplier: 'Example Supplier', ratePaise: 380_00 },
    { projectId: projectA, materialId: materialSteel, kind: 'delivery', quantity: 800, date: daysFromNow(-29), supplier: 'Example Supplier', ratePaise: 65_00 }
  ].map(row => ({ ...row, _id: id() }));

  const workers = [
    { name: 'Fictional Worker A', category: 'Mason', contractor: 'Example Contractor', phone: '0000000000', status: 'active' },
    { name: 'Fictional Worker B', category: 'Carpenter', contractor: 'Example Contractor', phone: '0000000000', status: 'active' }
  ].map(row => ({ ...row, _id: id() }));

  const attendance = workers.map(worker => ({
    _id: id(),
    projectId: projectA,
    workerId: worker._id,
    date: daysFromNow(-1),
    status: 'present',
    overtimeHours: 0
  }));

  return {
    marker: FICTIONAL_MARKER,
    users,
    customers,
    projects,
    assignments,
    stages,
    materials,
    materialPlans,
    materialSupplies,
    workers,
    attendance
  };
}
