// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { SpecialRecipe } from '../../../../types/specialRecipes';
import { COAL_88 } from '../../../../../plants/steam';

const isCustom = (settings: Record<string, unknown>) => settings.setup === 'custom';

const DESCRIPTION =
  'Set the plant to: Coal Feeder 88/s, Air Pump 50%, Exhaust Pump 40%, Water Pump 85%, Water Output Pressurization 20 MPa. These are readings of a running V1.1 plant from Fizzy Gamer\'s videos (it burned 85 coal/s of the 88). The amount of exhaust is not known: 12,000/s is the most that its pipe carries. Behind it stand 1 Heat Exchanger that feeds its cooled water to itself, 1 turbine, 1 Steam Condenser, 1 Cooling Tower and 1 Polisher. For other dial settings, choose Custom and enter your readings.';

const r_festive_coal_power_plant_01Base: SpecialRecipe['base'] = {
  id: 'r_festive_coal_power_plant_01',
  name: 'Coal Plant, 88 Coal/s',
  machine_id: 'm_festive_coal_power_plant',
  cycle_time: 1,
  power_use: 0,
  power_type: 'HV',
  powerEffects: [
    {
      power_type: 'HV',
      power_use: 0,
      label: 'HV Power Consumption',
    },
  ],
  pollution: 0,
  inputs: [
    {
      product_id: 'p_coal',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_festive_coal_power_plant_port_6', 'm_festive_coal_power_plant_port_7'],
    },
    {
      product_id: 'p_distilled_water',
      quantity: 0,
      allowZeroQuantity: true,
      port_ids: ['m_festive_coal_power_plant_port_5'],
    },
  ],
  outputs: [
    {
      product_id: 'p_distilled_water',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 0,
      port_ids: ['m_festive_coal_power_plant_port_4'],
    },
    {
      product_id: 'p_exhaust',
      quantity: 0,
      allowZeroQuantity: true,
      temperature: 0,
      port_ids: ['m_festive_coal_power_plant_port_3'],
    },
  ],
};

const r_festive_coal_power_plant_01: SpecialRecipe = {
  base: r_festive_coal_power_plant_01Base,

  description: DESCRIPTION,
  excludeFromAutocomplete: true,
  potentialInputs: ['p_coal', 'p_distilled_water'],
  potentialOutputs: ['p_distilled_water', 'p_exhaust'],
  settings: {
    setup: {
      type: 'select',
      label: 'Plant Setup',
      default: 'coal_88',
      options: [
        { label: '88 coal/s, 340 L/s of water at 419°C (measured)', value: 'coal_88' },
        { label: 'Custom (enter your readings)', value: 'custom' },
      ],
    },
    coal_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Coal Flow Rate (/s)',
      default: 0,
      min: 0,
    },
    water_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Water Flow Rate (L/s)',
      default: 0,
      min: 0,
    },
    exhaust_flow: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Exhaust Flow Rate (L/s)',
      default: 0,
      min: 0,
    },
    output_water_temperature: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Output Water Temperature (°C)',
      default: 0,
      min: -273.15,
    },
    exhaust_temperature: {
      type: 'number',
      visibleWhen: isCustom,
      label: 'Exhaust Temperature (°C)',
      default: 0,
      min: -273.15,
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
    const settings = isCustom(context.settings)
      ? context.settings
      : {
          coal_flow: COAL_88.coal,
          water_flow: COAL_88.water,
          exhaust_flow: COAL_88.exhaust,
          output_water_temperature: COAL_88.heat,
          exhaust_temperature: COAL_88.exhaustHeat,
          hv_power_consumption_mmf: COAL_88.power,
        };
    const coalFlow = (settings.coal_flow as number) ?? 0;
    const waterFlow = (settings.water_flow as number) ?? 0;
    const exhaustFlow = (settings.exhaust_flow as number) ?? 0;
    const outputWaterTemperature = (settings.output_water_temperature as number) ?? 0;
    const exhaustTemperature = (settings.exhaust_temperature as number) ?? 0;
    const powerConsumption = ((settings.hv_power_consumption_mmf as number) ?? 0) * 1_000_000;
    const recipe = {
      name: isCustom(context.settings) ? 'Custom Coal Plant' : 'Coal Plant, 88 Coal/s',

      power_use: powerConsumption,

      powerEffects: [
        {
          power_type: 'HV' as const,
          power_use: powerConsumption,
          label: 'HV Power Consumption',
        },
      ],

      inputs: [
        {
          product_id: 'p_coal',
          quantity: coalFlow,
          allowZeroQuantity: true,
          port_ids: ['m_festive_coal_power_plant_port_6', 'm_festive_coal_power_plant_port_7'],
        },
        {
          product_id: 'p_distilled_water',
          quantity: waterFlow,
          allowZeroQuantity: true,
          port_ids: ['m_festive_coal_power_plant_port_5'],
        },
      ],
      outputs: [
        {
          product_id: 'p_distilled_water',
          quantity: waterFlow,
          allowZeroQuantity: true,
          temperature: outputWaterTemperature,
          port_ids: ['m_festive_coal_power_plant_port_4'],
        },
        {
          product_id: 'p_exhaust',
          quantity: exhaustFlow,
          allowZeroQuantity: true,
          temperature: exhaustTemperature,
          port_ids: ['m_festive_coal_power_plant_port_3'],
        },
      ],
    };

    return recipe;
  },
};

export { r_festive_coal_power_plant_01 };
