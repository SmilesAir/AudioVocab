import { expect, it } from "vitest";
import { pickVoice } from "../src/services/speech";

const voices = (...langs: string[]) => langs.map((lang) => ({ lang }) as SpeechSynthesisVoice);

it("uses a Colombian voice if there is one, then Latin American, then any Spanish", () => {
  expect(pickVoice("es-CO", voices("es-ES", "es_US", "es_CO"))?.lang).toBe("es_CO");
  expect(pickVoice("es-CO", voices("en-US", "es_ES", "es_US"))?.lang).toBe("es_US");
  expect(pickVoice("es-CO", voices("en-US", "es-ES"))?.lang).toBe("es-ES");
  expect(pickVoice("es-ES", voices("es-US", "es-ES"))?.lang).toBe("es-ES");
});
