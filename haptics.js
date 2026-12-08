/*
 * Retour haptique, partagé par les deux modes.
 *
 * - Android et autres : API de vibration standard (navigator.vibrate).
 * - iPhone (Safari 18+) : Safari n'a pas cette API. On bascule un interrupteur
 *   natif caché (<input type="checkbox" switch>), ce qui déclenche le petit
 *   « clic » du moteur haptique. Safari ne l'accepte que juste après un toucher
 *   de l'utilisateur : on l'appelle donc depuis les gestionnaires de toucher.
 *
 * Aucun effet ailleurs (ordinateur, anciens iPhone) : la fonction ne fait rien.
 */
(function () {
  const VIBRATIONS = {
    tap: [12],
    double: [25, 70, 25],
    success: [30, 60, 30, 60, 80]
  };
  const IOS_CLICKS = { tap: 1, double: 2, success: 3 };

  let label = null;

  function iosSwitch() {
    if (label) return label;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.id = "swapit-haptic-switch";
    input.tabIndex = -1;
    input.setAttribute("aria-hidden", "true");

    label = document.createElement("label");
    label.htmlFor = input.id;
    label.setAttribute("aria-hidden", "true");
    label.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-10px;top:-10px;";
    label.appendChild(input);
    document.body.appendChild(label);
    return label;
  }

  window.haptic = function haptic(kind = "tap") {
    try {
      if (typeof navigator.vibrate === "function") {
        navigator.vibrate(VIBRATIONS[kind] || VIBRATIONS.tap);
        return;
      }
      const el = iosSwitch();
      const clicks = IOS_CLICKS[kind] || 1;
      for (let i = 0; i < clicks; i++) {
        setTimeout(() => el.click(), i * 90);
      }
    } catch (e) {
      /* pas de retour haptique sur cet appareil */
    }
  };
})();
