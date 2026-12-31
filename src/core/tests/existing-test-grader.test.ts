import { describe, expect, it } from "vitest";

import { gradeExistingTest } from "#core/existing-test-grader.ts";

describe("gradeExistingTest", () => {
  it("puts a strong existing test in the A range", () => {
    const result = gradeExistingTest(`
      import { beforeEach, describe, expect, it, vi } from 'vitest';
      import { renderWithProviders } from '@/tests/render';
      import { submitInvoiceMock } from '@/tests/mocks/digitax-data-layer';
      import { screen } from '@testing-library/react';

      const buildProps = () => ({ invoiceId: 'INV-1' });

      beforeEach(() => {
        submitInvoiceMock.mockReset();
      });

      describe('InvoiceForm', () => {
        it('submits the invoice payload and shows success feedback', async () => {
          renderWithProviders(<InvoiceForm {...buildProps()} />);
          screen.getByLabelText('Invoice number');
          await user.click(screen.getByRole('button', { name: 'Submit invoice' }));
          expect(submitInvoiceMock).toHaveBeenCalledWith({ invoiceId: 'INV-1' });
          expect(screen.getByRole('status')).toHaveTextContent('Invoice submitted');
        });
      });
    `);

    expect(result.total).toBeGreaterThanOrEqual(90);
    expect(result.grade).toBe("A");
    expect(result.requiresReview).toBe(false);
  });

  it("keeps brittle layout-coupled tests in the F range", () => {
    const result = gradeExistingTest(`
      import { describe, expect, it, vi } from 'vitest';
      import { render } from '@testing-library/react';

      const saveMock = vi.fn();

      describe('App', () => {
        it('renders correctly', () => {
          const { container, getByPlaceholderText } = render(<App />);
          getByPlaceholderText('Name');
          const buttons = container.querySelectorAll('button');
          buttons[1]?.click();
          expect(saveMock).toHaveBeenCalled();
        });
      });
    `);

    expect(result.total).toBeLessThan(60);
    expect(result.grade).toBe("F");
    expect(result.requiresReview).toBe(true);
  });

  it("moves a B test into A when exact payload and success assertions are added", () => {
    const before = gradeExistingTest(`
      import { beforeEach, describe, expect, it, vi } from 'vitest';
      import { renderWithProviders } from '@/tests/render';
      import { saveItemMock } from '@/tests/mocks/digitax-data-layer';
      import { screen } from '@testing-library/react';

      const buildProps = () => ({ itemId: 'ITEM-1' });

      beforeEach(() => {
        saveItemMock.mockReset();
      });

      describe('EditItemForm', () => {
        it('shows the save button', async () => {
          renderWithProviders(<EditItemForm {...buildProps()} />);
          screen.getByLabelText('Item name');
          screen.getByText('Edit item');
          expect(screen.getByRole('button')).toBeInTheDocument();
        });
      });
    `);

    const after = gradeExistingTest(`
      import { beforeEach, describe, expect, it, vi } from 'vitest';
      import { renderWithProviders } from '@/tests/render';
      import { saveItemMock } from '@/tests/mocks/digitax-data-layer';
      import { screen } from '@testing-library/react';

      const buildProps = () => ({ itemId: 'ITEM-1' });

      beforeEach(() => {
        saveItemMock.mockReset();
      });

      describe('EditItemForm', () => {
        it('saves the item payload and reports success', async () => {
          renderWithProviders(<EditItemForm {...buildProps()} />);
          screen.getByLabelText('Item name');
          screen.getByText('Edit item');
          await user.click(screen.getByRole('button', { name: 'Save changes' }));
          expect(saveItemMock).toHaveBeenCalledWith({ itemId: 'ITEM-1' });
          expect(screen.getByRole('status')).toHaveTextContent('Saved');
        });
      });
    `);

    expect(before.total).toBeGreaterThanOrEqual(80);
    expect(before.total).toBeLessThan(90);
    expect(after.grade).toBe("A");
    expect(after.total).toBeGreaterThan(before.total);
  });

  it("adds a mock-fidelity bonus for passthrough module mocks", () => {
    const withoutPassthrough = gradeExistingTest(`
      import { describe, expect, it, vi } from 'vitest';

      vi.mock('@digitax/data-layer', () => ({
        useInvoicesQuery: vi.fn(),
      }));

      describe('InvoiceModule', () => {
        it('renders the invoice heading', () => {
          expect(screen.getByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
        });
      });
    `);

    const withPassthrough = gradeExistingTest(`
      import { describe, expect, it, vi } from 'vitest';

      vi.mock('@digitax/data-layer', async (importOriginal) => {
        const actual = await importOriginal<typeof import('@digitax/data-layer')>();

        return {
          ...actual,
          useInvoicesQuery: vi.fn(),
        };
      });

      describe('InvoiceModule', () => {
        it('renders the invoice heading', () => {
          expect(screen.getByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
        });
      });
    `);

    expect(withPassthrough.signals.passthroughModuleMockCount).toBeGreaterThan(
      0
    );
    expect(withPassthrough.dimensions.mockFidelity).toBe(
      withoutPassthrough.dimensions.mockFidelity + 2
    );
  });
});

describe("actual module-mock export evidence", () => {
  const body = `describe("route", () => { it("shows the route", () => { render(<Route />); expect(screen.getByRole("status")).toHaveTextContent("Ready") }) })`;
  it.each([
    'vi.mock("next/navigation", async (importOriginal) => { const actual = await importOriginal<typeof import("next/navigation")>()\n return { ...actual, useRouter: vi.fn() } })',
    'vi.mock("next/navigation", async (loadOriginal) => { const actual = await loadOriginal(); return { ...actual, useRouter: vi.fn() }; })',
    'jest.mock("next/navigation", () => { const actual = jest.requireActual("next/navigation")\n return { ...actual, useRouter: jest.fn() } })',
  ])(
    "recognizes actual exports independent of semicolons and runner: %s",
    (mock) => {
      const grade = gradeExistingTest(`${mock}\n${body}`);
      expect(grade.signals.passthroughModuleMockCount).toBe(1);
      expect(grade.reasons).not.toContainEqual(
        expect.objectContaining({ code: "module-mock-replaces-exports" })
      );
    }
  );
  it.each([
    'vi.mock("next/navigation", () => ({ useRouter: vi.fn() }))',
    'vi.mock("next/navigation", async (importOriginal) => { const actual = await importOriginal(); return { useRouter: vi.fn() } })',
    'vi.mock("next/navigation", async (importOriginal) => { const actual = { useRouter: vi.fn() }; return { ...actual } })',
    'jest.mock("next/navigation", () => { const actual = jest.requireActual("another-module"); return { ...actual } })',
    'vi.mock("next/navigation", () => ({ useRouter: vi.fn() })); // const actual = await importOriginal(); return { ...actual }',
  ])("does not credit a replacement module factory: %s", (mock) => {
    const grade = gradeExistingTest(`${mock}\n${body}`);
    expect(grade.signals.passthroughModuleMockCount).toBe(0);
    expect(grade.reasons).toContainEqual(
      expect.objectContaining({ code: "module-mock-replaces-exports" })
    );
  });
  it("does not let a separate real module spread hide another package replacement", () => {
    const grade = gradeExistingTest(
      `vi.mock("next/navigation", async (importOriginal) => { const actual = await importOriginal()\n return { ...actual, useRouter:vi.fn() } })\n vi.mock("sdk", () => ({ session:vi.fn() }))\n${body}`
    );
    expect(grade.signals.passthroughModuleMockCount).toBe(1);
    expect(grade.reasons).toContainEqual(
      expect.objectContaining({ code: "module-mock-replaces-exports" })
    );
  });
});
