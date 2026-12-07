import { expect, test } from "vitest";
import { EmptyFileSystem } from "langium";
import { parseHelper } from "langium/test";
import { createRoboMlServices } from "../../src/language/robo-ml-module.js";
import type { RobotMLProgram } from "../../src/semantics/robo-ml-visitor.js";
import { RoboMlCompiler } from "../../src/semantics/compiler.js";

test('square : instantané du code Arduino généré', async () => {
    const services = createRoboMlServices(EmptyFileSystem);
    const parse = parseHelper<RobotMLProgram>(services.RoboMl);

    const document = await parse(`
        let void entry () {
            setSpeed(150 in mm)
            var number count = 0
            loop count < 5 { count = count + 1  square() }
        }
        let void square(){ Forward 30 in cm  Clock 90 }
    `, { validation: true });
    expect(document.parseResult.parserErrors).toHaveLength(0);

    const code = document.parseResult.value.accept(new RoboMlCompiler());
    expect(code).toMatchSnapshot();
});