// A colour pattern is not a symptom. Preserve mixed observations with concrete damage.
export function isNormalPigmentationObservation(text: string): boolean {
  const pattern = /variegat|(?:colour|color|green|yellow|red|orange).{0,55}pattern|pattern.{0,55}(?:colour|color|green|yellow|red|orange)|пестр|пёстр|окрас|рисунок|разноцвет/i;
  const damage = /yellowing|turn(?:s|ing)? yellow|chloros|wilt|droop|dry|crisp|scorch|burn|necros|rot|pest|lesion|damag|spread|loss|fading|brown|пожелт|желте|хлороз|вян|поник|сух|ожог|гнил|вредител|повреж|усых|распростран|коричнев/i;
  return pattern.test(text) && !damage.test(text);
}

export function visualConcerns(observations: string[]): string[] {
  return observations.filter((item) => !isNormalPigmentationObservation(item));
}
