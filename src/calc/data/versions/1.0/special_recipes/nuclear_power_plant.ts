// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { Recipe } from '../../../../types/data';
import type { SpecialRecipe } from '../../../../types/specialRecipes';
import { NUCLEAR, ROD_HOURS } from '../../../../../plants/steam';

const isCustom = (settings: Record<string, unknown>) => settings.setup === 'custom';
const isReady = (settings: Record<string, unknown>) => !isCustom(settings);

function rodsPerSecond(settings: Record<string, unknown>, key: string): number {
  return ((settings[key] as number) ?? 0) / 3600;
}

const r_nuclear_power_plant_01Base: SpecialRecipe['base'] = {
  id: 'r_nuclear_power_plant_01',
  name: 'Nuclear Plant, 4 Pumps',
  machine_id: 'm_nuclear_power_plant',
  cycle_time: 1,
  power_use: 0,
  power_type: 'HV',
  powerEffects: [
    {
      power_type: 'MV',
      power_use: 0,
      label: 'MV Power Consumption',
    },
    {
      power_type: 'HV',
      power_use: 0,
      label: 'HV Power Consumption',
    },
  ],
  pollution: 0,
  inputs: [
    {
      product_id: 'p_boric_acid',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_nuclear_power_plant_port_7'],
    },
    {
      product_id: 'p_contaminated_water',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_nuclear_power_plant_port_9'],
    },
    {
      product_id: 'p_low_enrichment_fuel_rod',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_nuclear_power_plant_port_12'],
    },
    {
      product_id: 'p_standard_fuel_rod',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_nuclear_power_plant_port_12'],
    },
    {
      product_id: 'p_mox_fuel_rod',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_nuclear_power_plant_port_12'],
    },
  ],
  outputs: [
    {
      product_id: 'p_contaminated_water',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 0,
      port_ids: ['m_nuclear_power_plant_port_8'],
    },
    {
      product_id: 'p_spent_fuel',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 18,
      port_ids: ['m_nuclear_power_plant_port_10'],
    },
    {
      product_id: 'p_spent_mox_fuel',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 18,
      port_ids: ['m_nuclear_power_plant_port_11'],
    },
  ],
};

const r_nuclear_power_plant_01: SpecialRecipe = {
  base: r_nuclear_power_plant_01Base,

  description:
    'A plant with all 4 pumps at full speed: 3,200 L/s of Contaminated Water for 8 Heat Exchangers and up to 4 turbines, with 4 Steam Condensers, 4 Cooling Towers and 8 Polishers. Send the cooled Contaminated Water back to the plant, never to the Heat Exchanger itself. The water temperature is an estimate, just below the warning at 400°C. The wiki names 1.32 GMF/s for such a plant, a little more than this gives. Keep Thermal Generation at about 4 GMF/s; above 6 GMF/s the core melts. How much power the plant uses is not known and not counted. With readings of your own, choose Custom.',
  excludeFromAutocomplete: true,
  potentialInputs: [
    'p_low_enrichment_fuel_rod',
    'p_standard_fuel_rod',
    'p_mox_fuel_rod',
    'p_boric_acid',
    'p_contaminated_water',
  ],
  potentialOutputs: ['p_spent_fuel', 'p_spent_mox_fuel', 'p_contaminated_water'],
  settings: {
    setup: {
      type: 'select',
      label: 'Plant Setup',
      default: 'full',
      options: [
        { label: '4 pumps, 3,200 L/s of water (estimate)', value: 'full' },
        { label: 'Custom (enter your readings)', value: 'custom' },
      ],
    },
    water_temperature: {
      type: 'number',
      label: 'Water Temperature from your Monitor (°C)',
      visibleWhen: isReady,
      default: NUCLEAR.heat,
      min: 0,
    },
    fuel: {
      type: 'select',
      label: 'Fuel Rods',
      visibleWhen: isReady,
      default: 'standard',
      options: [
        { label: 'Low Enrichment (last 3.5 hours)', value: 'low' },
        { label: 'Standard (last 35 hours)', value: 'standard' },
        { label: 'MOX (last 70 hours)', value: 'mox' },
      ],
    },
    fuel_rods: {
      type: 'number',
      label: 'Fuel Rods in the Core (of 316 places, the rest for Control Rods)',
      visibleWhen: isReady,
      default: NUCLEAR.rods,
      min: 0,
      max: 316,
      step: 1,
    },
    low_enrichment_fuel_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Low-Enrichment Fuel Rods (/h)',
      default: 0,
      min: 0,
    },
    standard_fuel_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Standard Fuel Rods (/h)',
      default: 0,
      min: 0,
    },
    mox_fuel_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'MOX Fuel Rods (/h)',
      default: 0,
      min: 0,
    },
    spent_fuel_output: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Spent Fuel Output (/h)',
      default: 0,
      min: 0,
    },
    spent_mox_output: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Spent MOX Fuel Output (/h)',
      default: 0,
      min: 0,
    },
    boric_acid_flow_per_second: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Boric Acid Flow Rate (/s)',
      default: 0,
      min: 0,
    },
    contaminated_water_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Contaminated Water Flow Rate (L/s)',
      default: 0,
      min: 0,
    },
    contaminated_water_temperature: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Contaminated Water Output Temperature (°C)',
      default: 0,
      min: -273.15,
    },
    mv_power_consumption_mmf: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'MV Power Consumption (MMF/s)',
      default: 0,
      min: 0,
    },
    hv_power_consumption_mmf: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'HV Power Consumption (MMF/s)',
      default: 0,
      min: 0,
    },
  },
  compute: (context) => {
    let settings = context.settings;
    if (isReady(settings)) {
      const fuel = String(settings.fuel ?? 'standard') as keyof typeof ROD_HOURS;
      const rods = Number(settings.fuel_rods ?? NUCLEAR.rods) / (ROD_HOURS[fuel] ?? ROD_HOURS.standard);
      settings = {
        [{ low: 'low_enrichment_fuel_flow', mox: 'mox_fuel_flow' }[fuel as string] ?? 'standard_fuel_flow']: rods,
        [fuel === 'mox' ? 'spent_mox_output' : 'spent_fuel_output']: rods,
        contaminated_water_flow: NUCLEAR.water,
        contaminated_water_temperature: Number(settings.water_temperature ?? NUCLEAR.heat),
      };
    }
    const mvPower = ((settings.mv_power_consumption_mmf as number) ?? 0) * 1_000_000;
    const hvPower = ((settings.hv_power_consumption_mmf as number) ?? 0) * 1_000_000;
    const boricAcidFlow = (settings.boric_acid_flow_per_second as number) ?? 0;
    const contaminatedWaterFlow = (settings.contaminated_water_flow as number) ?? 0;
    const inputs: Recipe['inputs'] = [
      {
        product_id: 'p_boric_acid',
        quantity: boricAcidFlow,
        allowZeroQuantity: true,
        port_ids: ['m_nuclear_power_plant_port_7'],
      },
      {
        product_id: 'p_contaminated_water',
        quantity: contaminatedWaterFlow,
        allowZeroQuantity: true,
        port_ids: ['m_nuclear_power_plant_port_9'],
      },
    ];
    inputs.push(
      ...[
        {
          product_id: 'p_low_enrichment_fuel_rod',
          quantity: rodsPerSecond(settings, 'low_enrichment_fuel_flow'),
          allowZeroQuantity: true,
          port_ids: ['m_nuclear_power_plant_port_12'],
        },
        {
          product_id: 'p_standard_fuel_rod',
          quantity: rodsPerSecond(settings, 'standard_fuel_flow'),
          allowZeroQuantity: true,
          port_ids: ['m_nuclear_power_plant_port_12'],
        },
        {
          product_id: 'p_mox_fuel_rod',
          quantity: rodsPerSecond(settings, 'mox_fuel_flow'),
          allowZeroQuantity: true,
          port_ids: ['m_nuclear_power_plant_port_12'],
        },
      ],
    );

    const outputs: Recipe['outputs'] = [
      {
        product_id: 'p_contaminated_water',
        quantity: contaminatedWaterFlow,
        allowZeroQuantity: true,
        temperature: (settings.contaminated_water_temperature as number) ?? 0,
        port_ids: ['m_nuclear_power_plant_port_8'],
      },
    ];
    outputs.push(
      ...[
        {
          product_id: 'p_spent_fuel',
          quantity: rodsPerSecond(settings, 'spent_fuel_output'),
          allowZeroQuantity: true,
          temperature: 18,
          port_ids: ['m_nuclear_power_plant_port_10'],
        },
        {
          product_id: 'p_spent_mox_fuel',
          quantity: rodsPerSecond(settings, 'spent_mox_output'),
          allowZeroQuantity: true,
          temperature: 18,
          port_ids: ['m_nuclear_power_plant_port_11'],
        },
      ],
    );

    const recipe = {
      name: isCustom(context.settings) ? 'Custom Nuclear Plant' : 'Nuclear Plant, 4 Pumps',
      power_use: mvPower + hvPower,

      powerEffects: [
        { power_type: 'MV' as const, power_use: mvPower, label: 'MV Power Consumption' },
        { power_type: 'HV' as const, power_use: hvPower, label: 'HV Power Consumption' },
      ],

      inputs,
      outputs,
    };

    return recipe;
  },
};

export { r_nuclear_power_plant_01 };
