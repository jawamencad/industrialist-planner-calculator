// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import type { SpecialRecipe } from '../../../../types/specialRecipes';
import { getMachine } from '../../../lookup';

interface TurbineParts {
  readonly blades: number;
  readonly chambers: number;
  readonly mediumCompressors: number;
  readonly airIntakes: number;
}

interface MeasuredSetup extends TurbineParts {
  readonly fuelFlow: number;
  readonly power: number;
  readonly oiledPower: number;
  readonly oilFlow: number;
}

const CUSTOM_SETUP = 'custom';
const FUEL_FLOW_PER_CHAMBER = 120;
const MAX_WATER_FLOW_PER_EXCHANGER = 240;

/** Methane turbines measured in-game, from the Industrialist wiki's Gas Turbine page. */
const MEASURED_SETUPS: Readonly<Record<string, MeasuredSetup>> = {
  methane_4_3_4_9: {
    blades: 4,
    chambers: 3,
    mediumCompressors: 4,
    airIntakes: 9,
    fuelFlow: 360,
    power: 62_300_000,
    oiledPower: 87_300_000,
    oilFlow: 1.247,
  },
  methane_3_3_3_7: {
    blades: 3,
    chambers: 3,
    mediumCompressors: 3,
    airIntakes: 7,
    fuelFlow: 360,
    power: 55_200_000,
    oiledPower: 77_300_000,
    oilFlow: 1.105,
  },
  methane_4_2_4_9: {
    blades: 4,
    chambers: 2,
    mediumCompressors: 4,
    airIntakes: 9,
    fuelFlow: 240,
    power: 37_500_000,
    oiledPower: 52_500_000,
    oilFlow: 0.75,
  },
};
const DEFAULT_SETUP_ID = 'methane_4_3_4_9';
const DEFAULT_SETUP = MEASURED_SETUPS[DEFAULT_SETUP_ID];

type Settings = Record<string, unknown>;

const getAmount = (settings: Settings, key: string): number => {
  const value = settings[key];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
};
const getMeasuredSetup = (settings: Settings): MeasuredSetup | undefined =>
  MEASURED_SETUPS[String(settings.setup)];
const isCustom = (settings: Settings) => !getMeasuredSetup(settings);
const usesOil = (settings: Settings) => settings.machine_oil === 'yes';
const hasHeatExchanger = (settings: Settings) => getAmount(settings, 'heat_exchangers') > 0;

function getParts(settings: Settings): TurbineParts {
  return (
    getMeasuredSetup(settings) ?? {
      blades: getAmount(settings, 'blades'),
      chambers: getAmount(settings, 'chambers'),
      mediumCompressors: getAmount(settings, 'medium_compressors'),
      airIntakes: getAmount(settings, 'air_intakes'),
    }
  );
}

function getPartCounts(settings: Settings): [machineId: string, count: number][] {
  const parts = getParts(settings);
  return [
    ['m_gas_turbine_generator', 1],
    ['m_gas_turbine_exhaust', 1],
    ['m_gas_turbine_large_compressor', 1],
    ['m_gas_turbine_air_intake_1', 1],
    ['m_gas_turbine_blades', parts.blades],
    ['m_gas_turbine_combustion_chamber_1', parts.chambers],
    ['m_gas_turbine_medium_compressor', parts.mediumCompressors],
    ['m_gas_turbine_air_intake_2', parts.airIntakes],
    ['m_gas_turbine_heat_exchanger', getAmount(settings, 'heat_exchangers')],
  ];
}

const countSetting = (label: string, defaultValue: number) => ({
  type: 'number' as const,
  label,
  visibleWhen: isCustom,
  default: defaultValue,
  min: 1,
  step: 1,
});

const r_gas_turbine_01: SpecialRecipe = {
  base: {
    id: 'r_gas_turbine_01',
    name: 'Gas Turbine 4:3:4:9',
    machine_id: 'm_gas_turbine',
    cycle_time: 1,
    power_use: -DEFAULT_SETUP.power,
    power_type: 'HV',
    pollution: 0,
    inputs: [{ product_id: 'p_methane', quantity: DEFAULT_SETUP.fuelFlow }],
    outputs: [],
  },
  description:
    'Ratios are Blades : Combustion Chambers : Medium Compressors : Air Intake2. The methane setups are in-game measurements from the wiki. For any other design, choose Custom and enter the readings from your turbine monitor; milza1000.github.io/Gas-Turbine-Calculator can help you plan one. Pollution varies by design and is 0 until you enter your reading.',
  excludeFromAutocomplete: true,
  potentialInputProductTypes: ['Fluid'],
  potentialOutputs: ['p_distilled_water'],
  settings: {
    setup: {
      type: 'select',
      label: 'Turbine Setup',
      default: DEFAULT_SETUP_ID,
      options: [
        { label: '4:3:4:9, 360 L/s Methane', value: 'methane_4_3_4_9' },
        { label: '3:3:3:7, 360 L/s Methane', value: 'methane_3_3_3_7' },
        { label: '4:2:4:9, 240 L/s Methane', value: 'methane_4_2_4_9' },
        { label: 'Custom (enter your readings)', value: CUSTOM_SETUP },
      ],
    },
    machine_oil: {
      type: 'select',
      label: 'Machine Oil',
      default: 'no',
      options: [
        { label: 'No', value: 'no' },
        { label: 'Yes', value: 'yes' },
      ],
    },
    fuel: {
      type: 'product',
      label: 'Fuel',
      visibleWhen: isCustom,
      productType: 'Fluid',
      default: 'p_methane',
    },
    fuel_flow: {
      type: 'number',
      label: `Total Fuel Flow (L/s; ${FUEL_FLOW_PER_CHAMBER} per chamber by default)`,
      visibleWhen: isCustom,
      default: DEFAULT_SETUP.fuelFlow,
      min: 0,
    },
    power_mmf: {
      type: 'number',
      label: 'Measured Power (MMF/s)',
      visibleWhen: isCustom,
      default: 0,
      min: 0,
    },
    oil_flow: {
      type: 'number',
      label: 'Measured Machine Oil Use (L/s)',
      visibleWhen: (settings) => isCustom(settings) && usesOil(settings),
      default: 0,
      min: 0,
    },
    blades: countSetting('Turbine Blades', DEFAULT_SETUP.blades),
    chambers: countSetting('Combustion Chambers', DEFAULT_SETUP.chambers),
    medium_compressors: countSetting('Medium Compressors', DEFAULT_SETUP.mediumCompressors),
    air_intakes: countSetting('Air Intake2 Count', DEFAULT_SETUP.airIntakes),
    pollution: {
      type: 'number',
      label: 'Measured Pollution (%/h)',
      default: 0,
      min: 0,
    },
    heat_exchangers: {
      type: 'number',
      label: 'Heat Exchangers',
      default: 0,
      min: 0,
      step: 1,
    },
    water_flow: {
      type: 'number',
      label: 'Distilled Water Flow (L/s)',
      visibleWhen: hasHeatExchanger,
      default: MAX_WATER_FLOW_PER_EXCHANGER,
      min: 0,
      getMax: (settings) =>
        MAX_WATER_FLOW_PER_EXCHANGER * Math.max(1, getAmount(settings, 'heat_exchangers')),
    },
    water_outlet_temperature: {
      type: 'number',
      label: 'Measured Water Outlet Temperature (°C)',
      visibleWhen: hasHeatExchanger,
      default: 250,
      min: -273.15,
    },
  },
  compute: ({ settings }) => {
    const measured = getMeasuredSetup(settings);
    const oiled = usesOil(settings);
    const power = measured
      ? oiled
        ? measured.oiledPower
        : measured.power
      : getAmount(settings, 'power_mmf') * 1_000_000;
    const oilFlow = measured ? measured.oilFlow : getAmount(settings, 'oil_flow');
    const parts = getParts(settings);
    const ratio = [parts.blades, parts.chambers, parts.mediumCompressors, parts.airIntakes];
    const waterFlow = Math.min(
      getAmount(settings, 'water_flow'),
      MAX_WATER_FLOW_PER_EXCHANGER * getAmount(settings, 'heat_exchangers'),
    );

    return {
      // The planner reads which parts it is built from.
      parts: {
        blades: parts.blades,
        chambers: parts.chambers,
        medium_compressors: parts.mediumCompressors,
        air_intakes: parts.airIntakes,
        heat_exchangers: getAmount(settings, 'heat_exchangers'),
      },
      name: `Gas Turbine ${ratio.join(':')}${oiled ? ' + Machine Oil' : ''}`,
      power_use: power === 0 ? 0 : -power,
      power_type: 'HV',
      pollution: getAmount(settings, 'pollution'),
      inputs: [
        {
          product_id: measured ? 'p_methane' : String(settings.fuel || 'p_methane'),
          quantity: measured ? measured.fuelFlow : getAmount(settings, 'fuel_flow'),
          allowZeroQuantity: true,
        },
        ...(oiled
          ? [{ product_id: 'p_machine_oil', quantity: oilFlow, allowZeroQuantity: true }]
          : []),
        ...(hasHeatExchanger(settings)
          ? [{ product_id: 'p_distilled_water', quantity: waterFlow, allowZeroQuantity: true }]
          : []),
      ],
      outputs: hasHeatExchanger(settings)
        ? [
            {
              product_id: 'p_distilled_water',
              quantity: waterFlow,
              allowZeroQuantity: true,
              temperature: Number(settings.water_outlet_temperature ?? 250),
            },
          ]
        : [],
    };
  },
  computeMachineCost: (settings) =>
    getPartCounts(settings).reduce(
      (total, [id, count]) => total + (getMachine(id, '1.1')?.cost ?? 0) * count,
      0,
    ),
  computeModelCount: (settings) =>
    getPartCounts(settings).reduce((total, [, count]) => total + count, 0),
  computeMachineSpace: (settings) =>
    getPartCounts(settings).reduce((total, [id, count]) => {
      const size = getMachine(id, '1.1')?.size;
      return total + (size ? size.x * size.y * count : 0);
    }, 0),
};

export { r_gas_turbine_01 };
