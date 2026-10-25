/** Independent arm joints (the rest of MyoArm's shoulder girdle is coupled to these by equality constraints). */
/** Joints the pose-mode sliders drive (the remaining MyoArm joints are coupled by equality constraints). */
export const POSE_JOINTS: { joint: string; group: 'shoulder' | 'elbow' | 'wrist' | 'finger' | 'thumb'; label: string }[] = [
  { joint: 'elv_angle_r', group: 'shoulder', label: 'shoulder: plane of elevation' },
  { joint: 'shoulder_elv_r', group: 'shoulder', label: 'shoulder: elevation' },
  { joint: 'shoulder_rot_r', group: 'shoulder', label: 'shoulder: axial rotation' },
  { joint: 'elbow_flexion_r', group: 'elbow', label: 'elbow flexion' },
  { joint: 'pro_sup_r', group: 'elbow', label: 'forearm pronation/supination' },
  { joint: 'flexion_r', group: 'wrist', label: 'wrist flexion/extension' },
  { joint: 'deviation_r', group: 'wrist', label: 'wrist radial/ulnar deviation' },
  { joint: 'cmc_flexion', group: 'thumb', label: 'thumb CMC flexion' },
  { joint: 'cmc_abduction', group: 'thumb', label: 'thumb CMC abduction' },
  { joint: 'mp_flexion_r', group: 'thumb', label: 'thumb MCP extension (− flexion)' },
  { joint: 'ip_flexion_r', group: 'thumb', label: 'thumb IP extension (− flexion)' },
  { joint: 'cmc4_flexion_r', group: 'finger', label: '4th metacarpal (CMC) flexion — hand arch' },
  { joint: 'cmc5_flexion_r', group: 'finger', label: '5th metacarpal (CMC) flexion — hand arch' },
  ...[2, 3, 4, 5].flatMap((d) => [
    { joint: `mcp${d}_flexion_r`, group: 'finger' as const, label: `finger ${d} MCP flexion` },
    { joint: `mcp${d}_abduction_r`, group: 'finger' as const, label: `finger ${d} MCP spread` },
    { joint: d === 4 ? 'pm4_flexion' : `pm${d}_flexion_r`, group: 'finger' as const, label: `finger ${d} PIP flexion` },
    { joint: d === 3 ? 'md3_flexion' : `md${d}_flexion_r`, group: 'finger' as const, label: `finger ${d} DIP flexion` },
  ]),
];

