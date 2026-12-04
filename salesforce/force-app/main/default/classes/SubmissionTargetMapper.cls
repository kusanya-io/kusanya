/**
 * Responsibility: create main and repeat records from stored Answers and an
 * immutable published definition, atomically with the mapped marker.
 */
public inherited sharing class SubmissionTargetMapper {
    private static final Integer MAX_ANSWERS = 8000;
    private static final Integer MAX_TARGETS = 6400;
    private static final Integer MAX_DEFINITIONS = 1000;
    private static final Integer MAX_FIELDS = 8000;
    private static final Integer MAX_DEPTH = 8;
    private static final Pattern DECIMAL_VALUE = Pattern.compile(
        '^[+-]?[0-9]+(\\.[0-9]+)?$'
    );
    private static final Set<String> INTERNAL_TYPES = new Set<String>{
        'answer__c',
        'choice__c',
        'choice_list__c',
        'error_log__c',
        'field_mapping__c',
        'folder__c',
        'form__c',
        'form_version__c',
        'mapping__c',
        'question__c',
        'skip_rule__c',
        'submission__c',
        'sync_log__c',
        'contentversion',
        'contentdocument',
        'contentdocumentlink'
    };

    private class MappingRefusedException extends Exception {
    }

    private class FieldRule {
        Field_Mapping__c definition;
        Schema.DescribeFieldResult field;
    }

    private class Rule {
        Mapping__c definition;
        Schema.SObjectType target;
        String objectName;
        Id recordType;
        Schema.SObjectField parentField;
        Schema.SObjectField submissionField;
        List<FieldRule> fields = new List<FieldRule>();
    }

    private class Target {
        SObject record;
        Target parent;
        Schema.SObjectField parentField;
        Integer depth;
        String objectName;
    }

    private class Plan {
        Id submissionId;
        Target mainRecord;
        List<Target> targets = new List<Target>();
    }

    // Null is the only success sentinel. Absence is never a successful result.
    public static Map<Id, String> execute(Map<Id, Submission__c> expected) {
        Map<Id, String> result = new Map<Id, String>();
        Set<Id> submissionIds = expected.keySet();
        if (submissionIds.isEmpty())
            return result;
        List<Submission__c> locked = [
            SELECT
                Id,
                Form_Version__c,
                Instance_Id__c,
                Channel__c,
                XML_Hash__c,
                Raw_XML_Version__c,
                Status__c,
                Parsed_At__c,
                Mapped_Record_Id__c
            FROM Submission__c
            WHERE Id IN :submissionIds
            WITH USER_MODE
            FOR UPDATE
        ];
        Set<Id> ready = new Set<Id>();
        Set<Id> versionIds = new Set<Id>();
        for (Submission__c submission : locked) {
            Submission__c admitted = expected.get(submission.Id);
            if (
                submission.Form_Version__c != admitted.Form_Version__c ||
                submission.Instance_Id__c != admitted.Instance_Id__c ||
                submission.Channel__c != admitted.Channel__c ||
                submission.XML_Hash__c != admitted.XML_Hash__c ||
                submission.Raw_XML_Version__c != admitted.Raw_XML_Version__c ||
                submission.Parsed_At__c != admitted.Parsed_At__c
            ) {
                result.put(submission.Id, 'INSTANCE_CONFLICT');
                continue;
            }
            if (
                submission.Status__c == 'Mapped' ||
                submission.Status__c == 'Reprocessed'
            ) {
                if (!String.isBlank(submission.Mapped_Record_Id__c))
                    result.put(submission.Id, null);
            } else if (
                submission.Status__c == 'Received' &&
                submission.Parsed_At__c != null &&
                String.isBlank(submission.Mapped_Record_Id__c)
            ) {
                ready.add(submission.Id);
                versionIds.add(submission.Form_Version__c);
            }
        }
        if (ready.isEmpty())
            return result;

        Integer definitionLimit = MAX_DEFINITIONS + 1;
        List<Mapping__c> definitions = [
            SELECT
                Id,
                Form_Version__c,
                Kind__c,
                Repeat_Question__c,
                Parent_Mapping__c,
                Parent_Lookup_Field__c,
                Target_Object__c,
                Record_Type__c,
                Collector_Field__c,
                Submission_Field__c,
                Upsert_External_Id_Field__c
            FROM Mapping__c
            WHERE Form_Version__c IN :versionIds
            WITH USER_MODE
            ORDER BY Order__c, Id
            LIMIT :definitionLimit
        ];
        if (definitions.size() > MAX_DEFINITIONS)
            return result;
        Set<Id> definitionIds = new Map<Id, Mapping__c>(definitions).keySet();
        Integer fieldLimit = MAX_FIELDS + 1;
        List<Field_Mapping__c> fields = [
            SELECT
                Mapping__c,
                Question__c,
                Target_Field__c,
                Source_Kind__c,
                Constant_Value__c,
                Transform__c
            FROM Field_Mapping__c
            WHERE Mapping__c IN :definitionIds
            WITH USER_MODE
            ORDER BY Id
            LIMIT :fieldLimit
        ];
        if (fields.size() > MAX_FIELDS)
            return result;
        Integer questionLimit = MAX_ANSWERS + 1;
        List<Question__c> questions = [
            SELECT Id, Form_Version__c, Parent__c, Type__c
            FROM Question__c
            WHERE Form_Version__c IN :versionIds
            WITH USER_MODE
            LIMIT :questionLimit
        ];
        if (questions.size() > MAX_ANSWERS)
            return result;
        Map<Id, Question__c> questionsById = new Map<Id, Question__c>(
            questions
        );
        Integer answerLimit = MAX_ANSWERS + 1;
        List<Answer__c> answers = [
            SELECT Submission__c, Question__c, Repeat_Path__c, Value__c
            FROM Answer__c
            WHERE Submission__c IN :ready AND Question__c != NULL
            WITH USER_MODE
            LIMIT :answerLimit
        ];
        if (answers.size() > MAX_ANSWERS)
            return result;

        Map<Id, List<Mapping__c>> definitionsByVersion = new Map<Id, List<Mapping__c>>();
        for (Mapping__c definition : definitions) {
            if (!definitionsByVersion.containsKey(definition.Form_Version__c))
                definitionsByVersion.put(
                    definition.Form_Version__c,
                    new List<Mapping__c>()
                );
            definitionsByVersion.get(definition.Form_Version__c)
                .add(definition);
        }
        Map<Id, List<Field_Mapping__c>> fieldsByMapping = new Map<Id, List<Field_Mapping__c>>();
        for (Field_Mapping__c rule : fields) {
            if (!fieldsByMapping.containsKey(rule.Mapping__c))
                fieldsByMapping.put(
                    rule.Mapping__c,
                    new List<Field_Mapping__c>()
                );
            fieldsByMapping.get(rule.Mapping__c).add(rule);
        }
        Map<Id, List<Answer__c>> answersBySubmission = new Map<Id, List<Answer__c>>();
        for (Answer__c answer : answers) {
            if (!answersBySubmission.containsKey(answer.Submission__c))
                answersBySubmission.put(
                    answer.Submission__c,
                    new List<Answer__c>()
                );
            answersBySubmission.get(answer.Submission__c).add(answer);
        }

        Map<String, Schema.SObjectType> typesByName = Schema.getGlobalDescribe();
        Map<Id, List<Rule>> rulesByVersion = new Map<Id, List<Rule>>();
        for (Id versionId : versionIds) {
            try {
                rulesByVersion.put(
                    versionId,
                    loadRules(
                        definitionsByVersion.get(versionId),
                        fieldsByMapping,
                        typesByName,
                        questionsById
                    )
                );
            } catch (MappingRefusedException error) {
                rulesByVersion.put(versionId, null);
            }
        }

        List<Plan> plans = new List<Plan>();
        Integer targets = 0;
        Map<Id, String> refused = new Map<Id, String>();
        for (Submission__c submission : locked) {
            if (!ready.contains(submission.Id))
                continue;
            List<Rule> rules = rulesByVersion.get(submission.Form_Version__c);
            if (rules == null) {
                refused.put(submission.Id, 'MAPPING_DEFINITION');
                continue;
            }
            try {
                Plan planned = makePlan(
                    submission.Id,
                    rules,
                    answersBySubmission.get(submission.Id)
                );
                if (targets + planned.targets.size() <= MAX_TARGETS) {
                    plans.add(planned);
                    targets += planned.targets.size();
                }
            } catch (MappingRefusedException error) {
                refused.put(submission.Id, 'MAPPING_VALUE');
            }
        }

        String writeFailure = plans.isEmpty() ? null : commitPlans(plans);
        if (!plans.isEmpty() && writeFailure == null) {
            for (Plan item : plans)
                result.put(item.submissionId, null);
        } else if (plans.size() == 1 && writeFailure == 'MAPPING_DML') {
            // A DML refusal can be attributed only when this was the sole plan.
            refused.put(plans[0].submissionId, 'MAPPING_DML');
        }
        if (!refused.isEmpty()) {
            List<Submission__c> failures = new List<Submission__c>();
            for (Id submissionId : refused.keySet()) {
                failures.add(
                    new Submission__c(
                        Id = submissionId,
                        Status__c = 'Failed',
                        Failed_Stage__c = 'mapping',
                        Error__c = refused.get(submissionId),
                        Ended_At__c = System.now()
                    )
                );
            }
            Database.update(failures, true, AccessLevel.USER_MODE);
            result.putAll(refused);
        }
        return result;
    }

    private static List<Rule> loadRules(
        List<Mapping__c> definitions,
        Map<Id, List<Field_Mapping__c>> fieldsByMapping,
        Map<String, Schema.SObjectType> typesByName,
        Map<Id, Question__c> questions
    ) {
        if (definitions == null || definitions.isEmpty())
            refuse();
        String owned = Submission__c.SObjectType.getDescribe()
            .getName()
            .toLowerCase();
        String prefix = owned.substring(
            0,
            owned.length() - 'submission__c'.length()
        );
        Map<Id, Rule> rules = new Map<Id, Rule>();
        Id rootId;
        for (Mapping__c definition : definitions) {
            Boolean main = definition.Kind__c == 'main';
            if (
                (main &&
                (rootId != null ||
                definition.Parent_Mapping__c != null)) ||
                (!main &&
                (definition.Kind__c != 'repeat' ||
                definition.Parent_Mapping__c == null)) ||
                definition.Collector_Field__c != null ||
                definition.Upsert_External_Id_Field__c != null
            )
                refuse();
            if (main)
                rootId = definition.Id;
            Rule rule = new Rule();
            rule.definition = definition;
            rule.target = typesByName.get(definition.Target_Object__c);
            if (rule.target == null)
                refuse();
            Schema.DescribeSObjectResult objectInfo = rule.target.getDescribe();
            rule.objectName = objectInfo.getName();
            String lowered = rule.objectName.toLowerCase();
            if (
                !objectInfo.isCreateable() ||
                !objectInfo.isQueryable() ||
                INTERNAL_TYPES.contains(lowered) ||
                (!String.isEmpty(prefix) && lowered.startsWith(prefix))
            )
                refuse();
            Map<String, Schema.SObjectField> targetFields = objectInfo.fields.getMap();
            Set<String> assigned = new Set<String>{ 'id', 'recordtypeid' };
            if (definition.Record_Type__c != null) {
                Schema.RecordTypeInfo recordType = objectInfo.getRecordTypeInfosByDeveloperName()
                    .get(definition.Record_Type__c);
                writableField(targetFields, 'RecordTypeId');
                if (
                    recordType == null ||
                    !recordType.isAvailable() ||
                    !recordType.isActive()
                )
                    refuse();
                rule.recordType = recordType.getRecordTypeId();
            }
            if (!main) {
                Question__c repeat = questions.get(
                    definition.Repeat_Question__c
                );
                if (
                    repeat == null ||
                    repeat.Type__c != 'repeat' ||
                    repeat.Form_Version__c != definition.Form_Version__c
                )
                    refuse();
                rule.parentField = claimField(
                    targetFields,
                    assigned,
                    definition.Parent_Lookup_Field__c
                );
            }
            if (definition.Submission_Field__c != null) {
                rule.submissionField = claimField(
                    targetFields,
                    assigned,
                    definition.Submission_Field__c
                );
                validateRelationship(
                    rule.submissionField,
                    Submission__c.SObjectType
                );
            }
            List<Field_Mapping__c> fieldDefinitions = fieldsByMapping.get(
                definition.Id
            );
            if (fieldDefinitions != null) {
                for (Field_Mapping__c field : fieldDefinitions) {
                    if (field.Source_Kind__c == 'question') {
                        Question__c question = questions.get(field.Question__c);
                        if (
                            question == null ||
                            question.Form_Version__c !=
                            definition.Form_Version__c ||
                            new Set<String>{ 'section', 'repeat', 'note' }
                                .contains(question.Type__c)
                        )
                            refuse();
                        Id sourceRepeat = enclosingRepeat(question, questions);
                        if (
                            !withinRepeat(
                                definition.Repeat_Question__c,
                                sourceRepeat,
                                questions
                            )
                        )
                            refuse();
                    } else if (field.Source_Kind__c != 'constant') {
                        refuse();
                    }
                    FieldRule assignment = new FieldRule();
                    assignment.definition = field;
                    assignment.field = claimField(
                            targetFields,
                            assigned,
                            field.Target_Field__c
                        )
                        .getDescribe();
                    if (
                        assignment.field.getType() ==
                        Schema.DisplayType.Reference ||
                        field.Transform__c == 'lookup_by_external_id' ||
                        field.Transform__c == 'file_url'
                    )
                        refuse();
                    rule.fields.add(assignment);
                }
            }
            rules.put(definition.Id, rule);
        }
        if (rootId == null)
            refuse();
        List<Rule> ordered = new List<Rule>{ rules.remove(rootId) };
        Set<Id> visited = new Set<Id>{ rootId };
        Map<Id, Rule> parents = new Map<Id, Rule>{ rootId => ordered[0] };
        while (!rules.isEmpty()) {
            Integer count = rules.size();
            for (Mapping__c definition : definitions) {
                if (
                    !rules.containsKey(definition.Id) ||
                    !visited.contains(definition.Parent_Mapping__c)
                )
                    continue;
                Rule rule = rules.remove(definition.Id);
                Rule parent = parents.get(definition.Parent_Mapping__c);
                validateRelationship(rule.parentField, parent.target);
                if (
                    !withinRepeat(
                        definition.Repeat_Question__c,
                        parent.definition.Repeat_Question__c,
                        questions
                    )
                )
                    refuse();
                ordered.add(rule);
                visited.add(definition.Id);
                parents.put(definition.Id, rule);
            }
            if (count == rules.size())
                refuse();
        }
        return ordered;
    }

    private static Id enclosingRepeat(
        Question__c question,
        Map<Id, Question__c> questions
    ) {
        Id versionId = question.Form_Version__c;
        for (
            Integer depth = 0; question.Parent__c != null && depth < 32; depth++
        ) {
            question = questions.get(question.Parent__c);
            if (question == null || question.Form_Version__c != versionId)
                refuse();
            if (question.Type__c == 'repeat')
                return question.Id;
        }
        if (question.Parent__c != null)
            refuse();
        return null;
    }

    private static Boolean withinRepeat(
        Id innerRepeat,
        Id expected,
        Map<Id, Question__c> questions
    ) {
        if (expected == null)
            return true;
        for (Integer depth = 0; innerRepeat != null && depth < 32; depth++) {
            if (innerRepeat == expected)
                return true;
            Question__c repeat = questions.get(innerRepeat);
            if (repeat == null || repeat.Type__c != 'repeat')
                refuse();
            innerRepeat = enclosingRepeat(repeat, questions);
        }
        return false;
    }

    private static Schema.SObjectField writableField(
        Map<String, Schema.SObjectField> fields,
        String name
    ) {
        Schema.SObjectField field = name == null ? null : fields.get(name);
        if (field == null || !field.getDescribe().isCreateable())
            refuse();
        return field;
    }

    private static Schema.SObjectField claimField(
        Map<String, Schema.SObjectField> fields,
        Set<String> assigned,
        String name
    ) {
        Schema.SObjectField field = writableField(fields, name);
        String canonical = field.getDescribe().getName().toLowerCase();
        if (assigned.contains(canonical))
            refuse();
        assigned.add(canonical);
        return field;
    }

    private static void validateRelationship(
        Schema.SObjectField field,
        Schema.SObjectType target
    ) {
        Schema.DescribeFieldResult info = field.getDescribe();
        if (
            info.getType() != Schema.DisplayType.Reference ||
            !info.getReferenceTo().contains(target)
        )
            refuse();
    }

    private static Plan makePlan(
        Id submissionId,
        List<Rule> rules,
        List<Answer__c> answers
    ) {
        Map<Id, Map<String, Answer__c>> byQuestion = new Map<Id, Map<String, Answer__c>>();
        if (answers != null) {
            for (Answer__c answer : answers) {
                String path = answer.Repeat_Path__c == null
                    ? ''
                    : answer.Repeat_Path__c;
                if (!byQuestion.containsKey(answer.Question__c))
                    byQuestion.put(
                        answer.Question__c,
                        new Map<String, Answer__c>()
                    );
                Map<String, Answer__c> indexed = byQuestion.get(
                    answer.Question__c
                );
                if (indexed.containsKey(path))
                    refuse();
                indexed.put(path, answer);
            }
        }
        Plan plan = new Plan();
        plan.submissionId = submissionId;
        Map<Id, Map<String, Target>> targetsByMapping = new Map<Id, Map<String, Target>>();
        for (Rule rule : rules) {
            Map<String, Target> targets = new Map<String, Target>();
            targetsByMapping.put(rule.definition.Id, targets);
            Boolean main = rule.definition.Kind__c == 'main';
            Map<String, Answer__c> repeats = byQuestion.get(
                rule.definition.Repeat_Question__c
            );
            List<String> paths = main
                ? new List<String>{ '' }
                : new List<String>();
            if (!main && repeats != null)
                paths.addAll(repeats.keySet());
            paths.sort();
            for (String path : paths) {
                Target row = new Target();
                row.objectName = rule.objectName;
                row.record = rule.target.newSObject();
                row.depth = 0;
                if (!main) {
                    if (String.isBlank(path))
                        refuse();
                    row.parent = parentAt(
                        targetsByMapping.get(rule.definition.Parent_Mapping__c),
                        path
                    );
                    if (row.parent == null || row.parent.depth == MAX_DEPTH)
                        refuse();
                    row.parentField = rule.parentField;
                    row.depth = row.parent.depth + 1;
                } else {
                    plan.mainRecord = row;
                }
                if (rule.recordType != null)
                    row.record.put('RecordTypeId', rule.recordType);
                if (rule.submissionField != null)
                    row.record.put(
                        rule.submissionField.getDescribe().getName(),
                        submissionId
                    );
                for (FieldRule field : rule.fields) {
                    Field_Mapping__c definition = field.definition;
                    Answer__c answer = definition.Source_Kind__c == 'question'
                        ? answerAt(byQuestion.get(definition.Question__c), path)
                        : null;
                    if (
                        definition.Source_Kind__c == 'question' &&
                        answer == null
                    )
                        continue;
                    String raw = answer == null
                        ? definition.Constant_Value__c
                        : answer.Value__c;
                    row.record.put(
                        field.field.getName(),
                        convertValue(raw, field)
                    );
                }
                targets.put(path, row);
                plan.targets.add(row);
                if (plan.targets.size() > MAX_TARGETS)
                    refuse();
            }
        }
        return plan;
    }

    private static Answer__c answerAt(
        Map<String, Answer__c> answers,
        String path
    ) {
        if (answers == null)
            return null;
        while (!answers.containsKey(path) && path != '')
            path = enclosingPath(path);
        return answers.get(path);
    }

    private static Target parentAt(Map<String, Target> parents, String path) {
        while (!parents.containsKey(path) && path != '')
            path = enclosingPath(path);
        return parents.get(path);
    }

    private static String enclosingPath(String path) {
        Integer separator = path.lastIndexOf('/');
        return separator <= 0 ? '' : path.substring(0, separator);
    }

    private static Object convertValue(String raw, FieldRule rule) {
        if (raw == null)
            return null;
        String transform = rule.definition.Transform__c;
        Schema.DisplayType kind = rule.field.getType();
        try {
            if (transform == 'text_truncate')
                return raw.left(rule.field.getLength());
            if (transform == 'boolean_yes_no') {
                if (raw.equalsIgnoreCase('yes'))
                    return true;
                if (raw.equalsIgnoreCase('no'))
                    return false;
                refuse();
            }
            if (transform == 'picklist_match') {
                String matched;
                for (
                    Schema.PicklistEntry entry : rule.field.getPicklistValues()
                ) {
                    if (
                        entry.isActive() &&
                        (raw.equalsIgnoreCase(entry.getValue()) ||
                        raw.equalsIgnoreCase(entry.getLabel()))
                    ) {
                        if (matched != null)
                            refuse();
                        matched = entry.getValue();
                    }
                }
                if (matched == null)
                    refuse();
                return matched;
            }
            if (transform == 'multi_select_join') {
                List<String> ordered = new List<String>();
                Set<String> found = new Set<String>();
                for (String value : raw.trim().split('\\s+')) {
                    if (value.contains(';'))
                        refuse();
                    if (!found.contains(value))
                        ordered.add(value);
                    found.add(value);
                }
                return String.join(ordered, ';');
            }
            if (
                transform == 'geopoint_lat' ||
                transform == 'geopoint_lng' ||
                transform == 'geopoint_accuracy'
            ) {
                List<String> coordinates = raw.trim().split('\\s+');
                if (coordinates.size() != 4)
                    refuse();
                Decimal lat = numberValue(coordinates[0]);
                Decimal lng = numberValue(coordinates[1]);
                Decimal accuracy = numberValue(coordinates[3]);
                numberValue(coordinates[2]);
                if (
                    lat < -90 ||
                    lat > 90 ||
                    lng < -180 ||
                    lng > 180 ||
                    accuracy < 0
                )
                    refuse();
                return transform == 'geopoint_lat'
                    ? lat
                    : (transform == 'geopoint_lng' ? lng : accuracy);
            }
            if (transform == 'date_only' || kind == Schema.DisplayType.Date)
                return Date.valueOf(raw);
            if (kind == Schema.DisplayType.DateTime)
                return (Datetime) JSON.deserialize(
                    JSON.serialize(raw),
                    Datetime.class
                );
            if (kind == Schema.DisplayType.Boolean) {
                if (raw == 'true' || raw == '1')
                    return true;
                if (raw == 'false' || raw == '0')
                    return false;
                refuse();
            }
            if (kind == Schema.DisplayType.Integer)
                return Integer.valueOf(raw);
            if (
                transform == 'number' ||
                kind == Schema.DisplayType.Double ||
                kind == Schema.DisplayType.Currency ||
                kind == Schema.DisplayType.Percent
            )
                return numberValue(raw);
            if (transform != 'none')
                refuse();
            return raw;
        } catch (Exception invalidValue) {
            refuse();
            return null;
        }
    }

    private static Decimal numberValue(String raw) {
        if (raw.length() > 40 || !DECIMAL_VALUE.matcher(raw).matches())
            refuse();
        return Decimal.valueOf(raw);
    }

    private static String commitPlans(List<Plan> plans) {
        List<Map<String, List<Target>>> levels = new List<Map<String, List<Target>>>();
        for (Integer depth = 0; depth <= MAX_DEPTH; depth++)
            levels.add(new Map<String, List<Target>>());
        Integer writes = 0;
        Integer rows = plans.size();
        for (Plan plan : plans) {
            for (Target target : plan.targets) {
                Map<String, List<Target>> level = levels[target.depth];
                if (!level.containsKey(target.objectName)) {
                    level.put(target.objectName, new List<Target>());
                    writes++;
                }
                level.get(target.objectName).add(target);
                rows++;
            }
        }
        if (
            Limits.getDmlStatements() + writes + 5 >=
            Limits.getLimitDmlStatements() ||
            Limits.getDmlRows() + rows + plans.size() >=
            Limits.getLimitDmlRows()
        )
            return 'MAPPING_RETRY';
        Savepoint beforeMapping = Database.setSavepoint();
        try {
            for (Map<String, List<Target>> level : levels) {
                List<String> objectNames = new List<String>(level.keySet());
                objectNames.sort();
                for (String objectName : objectNames) {
                    List<SObject> records = new List<SObject>();
                    for (Target target : level.get(objectName)) {
                        if (target.parent != null)
                            target.record.put(
                                target.parentField.getDescribe().getName(),
                                target.parent.record.Id
                            );
                        records.add(target.record);
                    }
                    Database.insert(records, true, AccessLevel.USER_MODE);
                }
            }
            List<Submission__c> mapped = new List<Submission__c>();
            for (Plan plan : plans) {
                mapped.add(
                    new Submission__c(
                        Id = plan.submissionId,
                        Status__c = 'Mapped',
                        Ended_At__c = System.now(),
                        Mapped_Record_Id__c = String.valueOf(
                            plan.mainRecord.record.Id
                        ),
                        Failed_Stage__c = null,
                        Error__c = null
                    )
                );
            }
            Database.update(mapped, true, AccessLevel.USER_MODE);
            return null;
        } catch (DmlException refusedWrite) {
            Database.rollback(beforeMapping);
            for (Integer index = 0; index < refusedWrite.getNumDml(); index++) {
                StatusCode reason = refusedWrite.getDmlType(index);
                if (
                    reason == StatusCode.REQUIRED_FIELD_MISSING ||
                    reason == StatusCode.FIELD_CUSTOM_VALIDATION_EXCEPTION ||
                    reason ==
                    StatusCode.INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST ||
                    reason == StatusCode.STRING_TOO_LONG ||
                    reason == StatusCode.FIELD_INTEGRITY_EXCEPTION
                )
                    return 'MAPPING_DML';
            }
            return 'MAPPING_RETRY';
        } finally {
            Database.releaseSavepoint(beforeMapping);
        }
    }

    private static void refuse() {
        throw new MappingRefusedException('SUBMISSION_MAPPING_REFUSED');
    }
}
