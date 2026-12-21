// Isolated V2 adapter. No production route or binding changes.
export async function publicLeadership(db) {
  const sql = `SELECT p.person_id AS personId, p.display_name AS name,
    g.name AS category, m.position AS role, m.start_date AS startDate,
    m.end_date AS endDate, m.display_order AS displayOrder
    FROM person_group_memberships m
    JOIN person_groups g ON g.group_id=m.group_id
    JOIN persons p ON p.person_id=m.person_id
    WHERE g.name IN ('Board','Founders','Presidents','Historical Leadership','Rabbinic Leadership')
      AND (g.name <> 'Board' OR (p.life_status='living'
        AND (m.start_date IS NULL OR m.start_date <= date('now'))
        AND (m.end_date IS NULL OR m.end_date >= date('now'))))
    ORDER BY g.name,m.display_order,p.person_id`;
  const {results}=await db.prepare(sql).all();
  return results.map(r=>({personId:r.personId,name:r.name,category:r.category,
    role:r.role,startDate:r.startDate,endDate:r.endDate,displayOrder:r.displayOrder}));
}
