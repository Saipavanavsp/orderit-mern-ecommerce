import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { Category } from '../models/Category.js';
import { Brand } from '../models/Brand.js';
import { slugify } from '../utils/slugify.js';
import { coverage, prepare } from './catalog.js';
import { invalidate } from '../services/cache.js';

// The caller supplies a rights-reviewed feed. No HTTP requests are made from feed URLs.
export async function importCatalog(rows, { publish = false } = {}) {
  const incoming = prepare(rows);
  const report = coverage(incoming);
  if (publish && !report.complete) throw Error('Publication requires exactly 400 reviewed models per category and coverage of every requested subcategory');
  const connection = mongoose.connection;
  const hello = await connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw Error('Catalog import requires MongoDB transactions');
  const result = await connection.transaction(async session => {
    const existing = await Product.find().select('name sku slug catalogKey source category brand isActive catalogDraft').session(session).lean();
    const groups = await Category.find().session(session).lean();
    const makers = await Brand.find().session(session).lean();
    const byKey = new Map(existing.filter(p => p.catalogKey).map(p => [p.catalogKey, p]));
    const bySource = new Map();
    for (const p of existing) {
      if (!p.source?.sourceId) continue;
      if (bySource.has(p.source.sourceId)) throw Error('Ambiguous existing source ID');
      bySource.set(p.source.sourceId, p);
    }
    const touched = new Set();
    const actions = [];
    let added = 0;
    for (const [index, p] of incoming.entries()) {
      const source = bySource.get(p.source.sourceId);
      const previous = byKey.get(p.catalogKey) || source;
      if (rows[index].legacySourceId && (!source || previous !== source)) throw Error('Unmatched legacy identity');
      if (previous && (touched.has(String(previous._id)) || (previous.catalogKey && previous.catalogKey !== p.catalogKey))) {
        throw Error('Conflicting model identity');
      }
      if (previous && previous.source?.sourceId !== p.source.sourceId) throw Error('Source changed for ' + p.name);
      if (previous && !previous.catalogDraft && !publish) throw Error('Draft runs cannot modify existing listings');
      if (previous && !previous.catalogDraft && !previous.isActive) throw Error('Archived listings require separate review');
      if (previous) touched.add(String(previous._id));
      let category = groups.find(c => c.name === p.category);
      if (!category) {
        category = new Category({ name: p.category });
        await category.save({ session });
        groups.push(category);
      }
      if (!category.isActive) throw Error('Inactive category ' + p.category);
      let brand = makers.find(b => b.slug === slugify(p.brand));
      if (!brand) {
        brand = new Brand({ name: p.brand });
        await brand.save({ session });
        makers.push(brand);
      }
      if (!brand.isActive || (previous && String(previous.brand) !== String(brand._id))) throw Error('Brand conflict ' + p.brand);
      if (publish) {
        if (!category.subCategories.includes(p.subCategory)) category.subCategories.push(p.subCategory);
        if (!brand.categories.some(id => String(id) === String(category._id))) brand.categories.push(category._id);
      }
      const product = new Product({ ...p, brand: brand._id, category: category._id, catalogDraft: !publish, isActive: publish });
      await product.validate();
      const values = product.toObject({ virtuals: false });
      if (!previous) {
        actions.push({ insertOne: { document: values } });
        added++;
      } else {
        // Never recreate a product or reset customer activity, stock, reservations or historical URLs.
        for (const key of ['_id','slug','rating','numReviews','soldCount','reservedCount','adjustments','stock','isFeatured']) delete values[key];
        if (previous.sku) delete values.sku;
        if (previous.catalogDraft && publish) values.stock = p.stock;
        actions.push({ updateOne: { filter: { _id: previous._id }, update: { $set: values } } });
      }
    }
    if (publish) {
      if (existing.some(p => p.isActive && !touched.has(String(p._id)))) throw Error('Existing active product missing from review');
      for (const c of groups) await Category.updateOne({ _id: c._id }, { $addToSet: { subCategories: { $each: c.subCategories } } }, { session });
      for (const b of makers) await Brand.updateOne({ _id: b._id }, { $addToSet: { categories: { $each: b.categories } } }, { session });
    }
    await Product.bulkWrite(actions, { session, ordered: true });
    const active = await Product.countDocuments({ isActive: true }).session(session);
    if (publish && active !== 2400) throw Error('Final active inventory mismatch');
    return { added, updated: incoming.length - added, active, ...report };
  });
  if (publish) await invalidate();
  return result;
}
