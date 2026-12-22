import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Edit3,
  Plus,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  HVAC_SKILLS,
  Technician,
  TechRole,
  TechStatus,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { addDays, formatShortDate, toDateString } from '../utils/scheduling';
import { CopyNameButton } from './CopyNameButton';

interface CrewManagerViewProps {
  workspace: Workspace | null;
  technicians: Technician[];
  onUpdateWorkspace: (
    updates: Partial<
      Pick<Workspace, 'companyName' | 'hqAddress' | 'hqLat' | 'hqLng' | 'hqPlaceId' | 'hqCoordsCachedAt' | 'hasHq'>
    >
  ) => Promise<void>;
  onCreateTech: (input: Omit<Technician, 'id' | 'ownerId'>) => Promise<void>;
  onUpdateTech: (
    techId: string,
    updates: Partial<Omit<Technician, 'id' | 'ownerId'>>
  ) => Promise<void>;
  onDeleteTech: (techId: string) => Promise<void>;
}

const TECH_COLORS = [
  '#157A4A',
  '#0F766E',
  '#1F945C',
  '#4338CA',
  '#334155',
  '#155E75',
  '#11633C',
  '#3730A3',
];

export const CrewManagerView: React.FC<CrewManagerViewProps> = ({
  workspace,
  technicians,
  onUpdateWorkspace,
  onCreateTech,
  onUpdateTech,
  onDeleteTech,
}) => {
  const today = toDateString(new Date());
  const nextSevenDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(today, i)),
    [today]
  );

  const [companyName, setCompanyName] = useState(workspace?.companyName || 'Monomoy Mechanical');
  const [savingCompany, setSavingCompany] = useState(false);

  useEffect(() => {
    if (workspace?.companyName) {
      setCompanyName(workspace.companyName);
    }
  }, [workspace?.companyName]);

  // Add/Edit technician modal state
  const [editingTech, setEditingTech] = useState<Technician | null>(null);
  const [addingRole, setAddingRole] = useState<TechRole | null>(null);

  const [name, setName] = useState('');
  const [role, setRole] = useState<TechRole>('install');
  const [vanLabel, setVanLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [color, setColor] = useState('#157A4A');
  const [status, setStatus] = useState<TechStatus>('available');
  const [skills, setSkills] = useState<string[]>([]);
  const [baseAddress, setBaseAddress] = useState('');
  const [baseLat, setBaseLat] = useState(0);
  const [baseLng, setBaseLng] = useState(0);
  const [hasBaseLocation, setHasBaseLocation] = useState(false);
  const [daysOff, setDaysOff] = useState<string[]>([]);
  const [savingTech, setSavingTech] = useState(false);

  const installTechs = useMemo(
    () => technicians.filter((t) => t.role === 'install'),
    [technicians]
  );
  const installHelpers = useMemo(
    () => technicians.filter((t) => t.role === 'helper'),
    [technicians]
  );
  const emergencyTechs = useMemo(
    () => technicians.filter((t) => t.role === 'emergency'),
    [technicians]
  );

  const openEditor = (tech: Technician) => {
    setAddingRole(null);
    setEditingTech(tech);
    setName(tech.name);
    setRole(tech.role);
    setVanLabel(tech.vanLabel);
    setPhone(tech.phone);
    setColor(tech.color);
    setStatus(tech.status);
    setSkills([...tech.skills]);
    setBaseAddress(tech.baseAddress);
    setBaseLat(tech.baseLat);
    setBaseLng(tech.baseLng);
    setHasBaseLocation(tech.hasBaseLocation);
    setDaysOff([...tech.daysOff]);
  };

  const openAdd = (newRole: TechRole) => {
    setEditingTech(null);
    setAddingRole(newRole);
    setName('');
    setRole(newRole);
    setVanLabel(
      newRole === 'emergency'
        ? `Emergency Truck E-0${emergencyTechs.length + 1}`
        : newRole === 'helper'
          ? `Install Helper H-0${installHelpers.length + 1}`
          : `Install Truck I-0${installTechs.length + 1}`
    );
    setPhone('');
    setColor(
      newRole === 'emergency'
        ? '#DC2626'
        : TECH_COLORS[technicians.length % TECH_COLORS.length]
    );
    setStatus('available');
    setSkills(newRole === 'helper' ? ['Ductwork'] : ['Gas furnace/boiler', 'Ductwork']);
    setBaseAddress('');
    setBaseLat(0);
    setBaseLng(0);
    setHasBaseLocation(false);
    setDaysOff([]);
  };

  const closeModal = () => {
    setEditingTech(null);
    setAddingRole(null);
  };

  const handleSaveTech = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingTech(true);
    try {
      const payload = {
        name: name.trim(),
        role,
        vanLabel: vanLabel.trim(),
        phone: phone.trim(),
        color,
        status,
        skills,
        baseAddress,
        baseLat,
        baseLng,
        hasBaseLocation,
        daysOff,
      };
      if (editingTech) {
        await onUpdateTech(editingTech.id, payload);
      } else {
        await onCreateTech(payload);
      }
      closeModal();
    } finally {
      setSavingTech(false);
    }
  };

  const renderTechList = (list: Technician[], title: string, subtitle: string, listRole: TechRole) => {
    const headerTone =
      listRole === 'emergency'
        ? 'bg-red-50/75 border-red-200'
        : listRole === 'helper'
          ? 'bg-teal-50/80 border-teal-200'
          : 'bg-blue-50/80 border-blue-200';
    const cardBorder =
      listRole === 'emergency'
        ? 'border-red-200'
        : listRole === 'helper'
          ? 'border-teal-200'
          : 'border-blue-200';
    return (
      <div className={`bg-white border ${cardBorder} rounded-lg overflow-hidden`}>
        <div className={`px-4 py-3 ${headerTone} border-b flex items-center justify-between gap-2`}>
          <div>
            <h3 className="text-sm font-semibold text-blue-950">
              {title} ({list.length})
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => openAdd(listRole)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add{' '}
            {listRole === 'emergency'
              ? 'Emergency Tech'
              : listRole === 'helper'
                ? 'Install Helper'
                : 'Install Tech'}
          </button>
        </div>

      <div className="divide-y divide-slate-200">
        {list.map((tech) => (
          <div
            key={tech.id}
            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60"
          >
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: tech.color }}
                />
                <span className="inline-flex items-center gap-0.5">
                  <span className="text-sm font-bold text-slate-900">{tech.name}</span>
                  <CopyNameButton name={tech.name} />
                </span>
                <span className="text-slate-300">·</span>
                <span className="font-mono text-slate-600">{tech.vanLabel}</span>
                <span className="text-slate-300">·</span>
                <span
                  className={`font-semibold capitalize ${
                    tech.status === 'off_duty' ? 'text-slate-400' : 'text-emerald-700'
                  }`}
                >
                  {tech.status.replace('_', ' ')}
                </span>
              </div>
              <div className="text-xs text-slate-600">
                Skills: {tech.skills.join(' · ') || 'None selected'}
              </div>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                <span>
                  Base: {tech.hasBaseLocation ? tech.baseAddress : 'Uses Shop HQ'}
                </span>
                {tech.daysOff.length > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-amber-700">
                      Days off: {tech.daysOff.map(formatShortDate).join(', ')}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openEditor(tech)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Skills &amp; Base
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Company Profile & Shop HQ */}
      <div className="bg-white border border-blue-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-blue-700" />
          <h2 className="text-sm font-semibold text-blue-950">
            Company Profile &amp; Shop Headquarters (Cape Cod, MA)
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="company-name" className="block text-xs font-semibold text-slate-700 mb-1">
              HVAC Company Name
            </label>
            <div className="flex items-center gap-2">
              <input
                id="company-name"
                type="text"
                maxLength={VALIDATION_LIMITS.companyNameMax}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={savingCompany}
                onClick={async () => {
                  setSavingCompany(true);
                  try {
                    await onUpdateWorkspace({ companyName: companyName.trim() || 'Monomoy Mechanical' });
                  } finally {
                    setSavingCompany(false);
                  }
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="hq-address" className="block text-xs font-semibold text-slate-700 mb-1">
              Shop Headquarters Address (Route Origin)
            </label>
            <AddressAutocompleteInput
              id="hq-address"
              value={workspace?.hqAddress || ''}
              hasCoordinates={Boolean(workspace?.hasHq)}
              placeholder="Search your Cape Cod / Massachusetts shop address..."
              onSelect={async (resolved) => {
                await onUpdateWorkspace({
                  hqAddress: resolved.address,
                  hqLat: resolved.lat,
                  hqLng: resolved.lng,
                  ...(resolved.placeId ? { hqPlaceId: resolved.placeId } : {}),
                  hqCoordsCachedAt: resolved.cachedAt || new Date().toISOString(),
                  hasHq: true,
                });
              }}
            />
          </div>
        </div>
      </div>

      {/* Emergency Install Techs */}
      {renderTechList(
        emergencyTechs,
        'Emergency Install Techs',
        'Rapid-response technicians prioritized for emergency installs and available across the install crew schedule.',
        'emergency'
      )}

      {/* Dedicated Lead Install Technicians Section */}
      {renderTechList(
        installTechs,
        'Install Technicians (Leads)',
        'Lead multi-day installers matched by skills (Gas furnace/boiler, Oil furnace/boiler, Ductwork, Plumbing/Gas).',
        'install'
      )}

      {/* Install Helpers Section */}
      {renderTechList(
        installHelpers,
        'Install Helpers',
        'Partnered with lead installers on multi-person jobs; never scheduled solo without a lead installer.',
        'helper'
      )}

      {/* Technician Edit/Create Modal */}
      {(editingTech || addingRole) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {role === 'emergency' ? (
                  <AlertTriangle className="w-4 h-4 text-red-600" />
                ) : (
                  <Wrench className="w-4 h-4 text-blue-700" />
                )}
                <h3 className="text-sm font-bold text-slate-900">
                  {editingTech ? `Edit ${editingTech.name}` : 'Add Team Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTech} className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.nameMax}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Team Role
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as TechRole)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                  >
                    <option value="install">Install Technician (Lead)</option>
                    <option value="helper">Install Helper (Partners w/ Installer)</option>
                    <option value="emergency">Emergency Install Tech</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Truck Label
                  </label>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.vanLabelMax}
                    value={vanLabel}
                    onChange={(e) => setVanLabel(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={VALIDATION_LIMITS.phoneMax}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TechStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                  >
                    <option value="available">Available</option>
                    <option value="on_job">On Job</option>
                    <option value="en_route">En Route</option>
                    <option value="off_duty">Off Duty</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Starting Base Address (optional — defaults to Shop HQ)
                </label>
                <AddressAutocompleteInput
                  value={baseAddress}
                  hasCoordinates={hasBaseLocation}
                  placeholder="Search Massachusetts starting location..."
                  onSelect={(resolved) => {
                    setBaseAddress(resolved.address);
                    setBaseLat(resolved.lat);
                    setBaseLng(resolved.lng);
                    setHasBaseLocation(true);
                  }}
                  onClear={() => {
                    setBaseAddress('');
                    setBaseLat(0);
                    setBaseLng(0);
                    setHasBaseLocation(false);
                  }}
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Technician Skills
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {HVAC_SKILLS.map((skill) => {
                    const active = skills.includes(skill);
                    return (
                      <button
                        key={skill}
                        type="button"
                        onClick={() =>
                          setSkills((prev) =>
                            prev.includes(skill)
                              ? prev.filter((s) => s !== skill)
                              : [...prev, skill]
                          )
                        }
                        className={`px-2.5 py-1.5 text-left text-xs font-medium rounded border flex items-center justify-between cursor-pointer ${
                          active
                            ? 'bg-blue-50 border-blue-600 text-blue-900'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <span className="truncate">{skill}</span>
                        {active && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Toggle Scheduled Days Off (Next 7 Days)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {nextSevenDays.map((day) => {
                    const isOff = daysOff.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          setDaysOff((prev) =>
                            prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
                          )
                        }
                        className={`px-2.5 py-1.5 text-xs font-mono rounded border cursor-pointer ${
                          isOff
                            ? 'bg-amber-50 border-amber-400 text-amber-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {formatShortDate(day)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
                <div>
                  {editingTech && (
                    <button
                      type="button"
                      disabled={savingTech}
                      onClick={async () => {
                        setSavingTech(true);
                        try {
                          await onDeleteTech(editingTech.id);
                          closeModal();
                        } finally {
                          setSavingTech(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingTech}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                  >
                    {savingTech ? 'Saving...' : 'Save Technician'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
