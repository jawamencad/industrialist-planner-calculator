// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { SpecialRecipe } from '../../../../types/specialRecipes';
import { getMachine } from '../../../lookup';
import { bestTurbine, usedSteamHeat } from '../../../../../plants/steam';

const isCustom = (settings: Record<string, unknown>) => settings.setup === 'custom';

const description =
  'Picks the most efficient V1.1 turbine for the steam it gets, from the numbers on the wiki. They cover 6,000, 12,000 and 24,000 steam/s; in between it is an estimate. It assumes no steam bypass and the generator engaged as far as RPM Change allows. The temperature of the used steam is an estimate from V1.0. Order of the parts: Input, High Pressure, 1 Intermediate Pressure, Low Pressure, Generator, Output.';

const r_modular_turbine_01Base: SpecialRecipe['base'] = {
  id: 'r_modular_turbine_01',
  name: 'Modular Turbine 2:3',
  machine_id: 'm_modular_turbine',
  cycle_time: 1,
  power_use: 0,
  power_type: 'HV',
  powerEffects: [
    {
      power_type: 'HV',
      power_use: 0,
      label: 'HV Power Production',
    },
  ],
  pollution: 0,
  inputs: [
    {
      product_id: 'p_high_pressure_steam',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_turbine_input_port_1', 'm_turbine_input_port_2'],
    },
  ],
  outputs: [
    {
      product_id: 'p_low_pressure_steam',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 0,
      port_ids: ['m_turbine_output_port_1', 'm_turbine_output_port_2'],
    },
  ],
};

const r_modular_turbine_01: SpecialRecipe = {
  base: r_modular_turbine_01Base,

  description,
  excludeFromAutocomplete: true,
  potentialInputs: ['p_high_pressure_steam'],
  potentialOutputs: ['p_low_pressure_steam'],
  thermal: { inlets: { 0: 'input_steam_temperature' } },
  settings: {
    setup: {
      type: 'select',
      label: 'Turbine Setup',
      default: 'best',
      dynamicLabel: (settings, _globalSettings, context) => {
        if (isCustom(settings)) return 'Turbine Setup';
        const heat = context?.temperatures[0] ?? Number(settings.input_steam_temperature);
        const best = bestTurbine(Number(settings.steam_flow), heat);
        const power = `${(best.power / 1_000_000).toFixed(1)} MMF/s`;
        return best.source === 'none'
          ? `Turbine Setup - makes no power: ${best.why}`
          : `Turbine Setup - ${best.hpt} High : ${best.lpt} Low, ${best.source === 'wiki' ? power : `about ${power} (estimate)`}`;
      },
      options: [
        { label: 'Most efficient (automatic)', value: 'best' },
        { label: 'Custom (enter your readings)', value: 'custom' },
      ],
    },
    steam_flow: {
      type: 'number',
      label: 'Steam Flow Rate (L/s)',
      default: 12000,
      min: 0,
      max: 24000,
    },
    input_steam_temperature: {
      type: 'number',
      label: 'Input Steam Temperature (°C)',
      default: 377,
      min: -273.15,
    },
    output_steam_temperature: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Output Steam Temperature (°C)',
      default: 0,
      min: -273.15,
    },
    hpt_count: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'HPT Count',
      default: 0,
      min: 0,
      step: 1,
    },
    lpt_count: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'LPT Count',
      default: 0,
      min: 0,
      step: 1,
    },
    hv_power_production_mmf: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'HV Power Production (MMF/s)',
      default: 0,
      min: 0,
    },
  },
  compute: (context) => {
    const settings = context.settings;
    const steamFlow = (settings.steam_flow as number) ?? 0;
    const heat = (context.temperatures[0] ?? settings.input_steam_temperature ?? 0) as number;
    const best = isCustom(settings) ? null : bestTurbine(steamFlow, heat);
    const outputSteamTemperature = best
      ? usedSteamHeat(heat)
      : ((settings.output_steam_temperature as number) ?? 0);
    const powerProduction = best
      ? best.power
      : ((settings.hv_power_production_mmf as number) ?? 0) * 1_000_000;
    const parts = {
      hpt_count: best?.hpt ?? (settings.hpt_count as number) ?? 0,
      lpt_count: best?.lpt ?? (settings.lpt_count as number) ?? 0,
    };
    const powerOutput = powerProduction === 0 ? 0 : -powerProduction;
    const recipe = {
      name: `${best ? 'Modular' : 'Custom'} Turbine ${parts.hpt_count}:${parts.lpt_count}`,
      // The planner and the totals read which parts it is built from.
      parts,
      power_use: powerOutput,

      powerEffects: [
        {
          power_type: 'HV' as const,
          power_use: powerOutput,
          label: 'HV Power Production',
        },
      ],

      inputs: [
        {
          product_id: 'p_high_pressure_steam',
          quantity: steamFlow,
          allowZeroQuantity: true,
          port_ids: ['m_turbine_input_port_1', 'm_turbine_input_port_2'],
        },
      ],
      outputs: [
        {
          product_id: 'p_low_pressure_steam',
          quantity: steamFlow,
          allowZeroQuantity: true,
          temperature: outputSteamTemperature,
          port_ids: ['m_turbine_output_port_1', 'm_turbine_output_port_2'],
        },
      ],
    };

    return recipe;
  },
  computeMachineCost: (settings) => {
    const hptCount = (settings.hpt_count as number) ?? 0;
    const lptCount = (settings.lpt_count as number) ?? 0;
    const getCost = (id: string) => getMachine(id)?.cost ?? 0;

    return (
      getCost('m_turbine_input') +
      getCost('m_intermediate_pressure_turbine') +
      getCost('m_low_pressure_turbine') * Math.max(1, lptCount) +
      getCost('m_turbine_generator') +
      getCost('m_turbine_output') +
      getCost('m_high_pressure_turbine') * hptCount
    );
  },
  computeModelCount: (settings) => {
    const hptCount = (settings.hpt_count as number) ?? 0;
    const lptCount = (settings.lpt_count as number) ?? 0;
    const inputFlow = (settings.steam_flow as number) ?? 0;
    const inputOutputCount = inputFlow > 12000 ? 6 : 4;

    return hptCount + lptCount + 1 + inputOutputCount + 2;
  },
  computeMachineSpace: (settings) => {
    const hptCount = (settings.hpt_count as number) ?? 0;
    const lptCount = (settings.lpt_count as number) ?? 0;
    const area = (id: string) => {
      const machine = getMachine(id);
      return machine ? machine.size.x * machine.size.y : 0;
    };

    return (
      area('m_turbine_input') +
      area('m_intermediate_pressure_turbine') +
      area('m_low_pressure_turbine') * Math.max(1, lptCount) +
      area('m_turbine_generator') +
      area('m_turbine_output') +
      area('m_high_pressure_turbine') * hptCount
    );
  },
};

export { r_modular_turbine_01 };
