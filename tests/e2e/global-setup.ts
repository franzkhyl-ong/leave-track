import { resetNamedDatabase } from '../support/test-db';
import { E2E_DATABASE } from './config';

/** Every run starts from the seed, so submissions from an earlier run can't 409. */
export default async function globalSetup() {
  await resetNamedDatabase(E2E_DATABASE);
}
