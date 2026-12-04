/**
 * Responsibility: prove raw receipt is permission-gated, byte-attested,
 * idempotent and private, and never confuses receipt with completed mapping.
 */
@IsTest
private class SubmissionIngestResourceTest {
    @IsTest
    static void receivesExactBytesAndReplaysWithoutDuplicateRecords() {
        User integration;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            integration = createUser('ingestok');
            assignPermission(integration.Id, 'Kusanya_Integration');
        }
        Blob xml = Blob.valueOf(
            '<data><meta><instanceID>uuid:123e4567-e89b-12d3-a456-426614174000</instanceID></meta></data>'
        );
        System.runAs(integration) {
            Form_Version__c version = publishedVersion();
            String relayId = '20000000-0000-4000-8000-000000000001';
            String instanceId = 'uuid:123e4567-e89b-12d3-a456-426614174000';
            String body = requestBody(
                relayId,
                String.valueOf(version.Id).substring(0, 15),
                instanceId,
                xml,
                null
            );
            RestResponse first = invoke('POST', 'application/json', body);
            Assert.areEqual(200, first.statusCode);
            assertOutcome(first, relayId, 'received', 'RECEIVED');
            Submission__c stored = [
                SELECT
                    Id,
                    Status__c,
                    XML_Hash__c,
                    Raw_XML_Version__c,
                    Parsed_At__c
                FROM Submission__c
                WHERE Instance_Id__c = :instanceId
            ];
            Assert.areEqual('Received', stored.Status__c);
            Assert.isNotNull(stored.Raw_XML_Version__c);
            Assert.isNotNull(stored.Parsed_At__c);
            ContentVersion raw = [
                SELECT VersionData, ContentDocumentId
                FROM ContentVersion
                WHERE Id = :stored.Raw_XML_Version__c
            ];
            Assert.areEqual(
                EncodingUtil.base64Encode(xml),
                EncodingUtil.base64Encode(raw.VersionData)
            );
            Assert.areEqual(
                1,
                [
                    SELECT COUNT()
                    FROM ContentDocumentLink
                    WHERE
                        LinkedEntityId = :stored.Id
                        AND ContentDocumentId = :raw.ContentDocumentId
                ]
            );

            RestResponse replay = invoke('POST', 'application/json', body);
            Assert.areEqual(200, replay.statusCode);
            assertOutcome(replay, relayId, 'received', 'ALREADY_RECEIVED');
            Assert.areEqual(1, [SELECT COUNT() FROM Submission__c]);
            Assert.areEqual(3, [SELECT COUNT() FROM ContentVersion]);

            stored.Status__c = 'Mapped';
            update stored;
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'mapped',
                'ALREADY_MAPPED'
            );
            Assert.areEqual(1, [SELECT COUNT() FROM Submission__c]);
        }
    }

    @IsTest
    static void refusesConflictsMalformedBodiesAndUngrantedCallers() {
        User integration;
        User ordinary;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            integration = createUser('ingestbad');
            ordinary = createUser('ingestno');
            assignPermission(integration.Id, 'Kusanya_Integration');
        }
        Blob xml = Blob.valueOf(
            '<data><meta><instanceID>uuid:123e4567-e89b-12d3-a456-426614174001</instanceID></meta></data>'
        );
        String relayId = '20000000-0000-4000-8000-000000000002';
        String instanceId = 'uuid:123e4567-e89b-12d3-a456-426614174001';
        System.runAs(integration) {
            Form_Version__c version = publishedVersion();
            String valid = requestBody(
                relayId,
                String.valueOf(version.Id),
                instanceId,
                xml,
                null
            );
            Assert.areEqual(
                200,
                invoke('POST', 'application/json', valid).statusCode
            );
            Blob changed = Blob.valueOf('<changed/>');
            assertOutcome(
                invoke(
                    'POST',
                    'application/json',
                    requestBody(
                        relayId,
                        String.valueOf(version.Id),
                        instanceId,
                        changed,
                        null
                    )
                ),
                relayId,
                'dead',
                'INSTANCE_CONFLICT'
            );
            for (
                String invalid : new List<String>{
                    '{}',
                    '[]',
                    valid.replace('"schemaVersion":1', '"schemaVersion":3'),
                    valid.replace(
                        '"schemaVersion":1',
                        '"schemaVersion":1,"schemaVersion":1'
                    ),
                    valid.replace(
                        EncodingUtil.base64Encode(xml),
                        EncodingUtil.base64Encode(Blob.valueOf('<tampered/>'))
                    ),
                    valid.replace('"channel":"phone"', '"channel":"email"')
                }
            ) {
                RestResponse refused = invoke(
                    'POST',
                    'application/json',
                    invalid
                );
                Assert.areEqual(400, refused.statusCode);
                Assert.isFalse(refused.responseBody.toString().contains('<'));
            }
            Assert.areEqual(
                405,
                invoke('GET', 'application/json', valid).statusCode
            );
            Assert.areEqual(
                415,
                invoke('POST', 'text/plain', valid).statusCode
            );
            SubmissionIngestResource.requestByteLimit = 10;
            Assert.areEqual(
                413,
                invoke('POST', 'application/json', valid).statusCode
            );
        }
        System.runAs(ordinary) {
            Integer dmlBefore = Limits.getDmlStatements();
            RestResponse forbidden = invoke('POST', null, null);
            Assert.areEqual(403, forbidden.statusCode);
            Assert.areEqual(dmlBefore, Limits.getDmlStatements());
        }
    }

    @IsTest
    static void isolatesOneMalformedXmlWithoutRollingBackValidReceipts() {
        User integration;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            integration = createUser('ingestmix');
            assignPermission(integration.Id, 'Kusanya_Integration');
        }
        System.runAs(integration) {
            Form_Version__c version = publishedVersion();
            Blob valid = Blob.valueOf('<data><legacy>kept</legacy></data>');
            Blob invalid = Blob.valueOf(
                '<!DOCTYPE data [<!ENTITY x "unsafe">]><data>&x;</data>'
            );
            String validRelay = '20000000-0000-4000-8000-000000000003';
            String invalidRelay = '20000000-0000-4000-8000-000000000004';
            String invalidInstance = 'uuid:123e4567-e89b-12d3-a456-426614174004';
            String body = JSON.serialize(
                new Map<String, Object>{
                    'schemaVersion' => 1,
                    'submissions' => new List<Object>{
                        requestItem(
                            validRelay,
                            String.valueOf(version.Id),
                            'uuid:123e4567-e89b-12d3-a456-426614174003',
                            valid,
                            'phone'
                        ),
                        requestItem(
                            invalidRelay,
                            String.valueOf(version.Id),
                            invalidInstance,
                            invalid,
                            'phone'
                        )
                    }
                }
            );

            RestResponse first = invoke('POST', 'application/json', body);
            Assert.areEqual(200, first.statusCode);
            assertOutcomeAt(first, 0, validRelay, 'received', 'RECEIVED');
            assertOutcomeAt(first, 1, invalidRelay, 'retry', 'PARSE_FAILED');
            Assert.areEqual(2, [SELECT COUNT() FROM Submission__c]);
            Assert.areEqual(
                1,
                [SELECT COUNT() FROM Submission__c WHERE Parsed_At__c != NULL]
            );
            Assert.areEqual(
                1,
                [SELECT COUNT() FROM Answer__c WHERE Node_Name__c = 'legacy']
            );

            RestResponse replay = invoke(
                'POST',
                'application/json',
                requestBody(
                    invalidRelay,
                    String.valueOf(version.Id),
                    invalidInstance,
                    invalid,
                    null
                )
            );
            assertOutcome(replay, invalidRelay, 'retry', 'PARSE_FAILED');
            Assert.areEqual(2, [SELECT COUNT() FROM Submission__c]);
        }
    }

    @IsTest
    static void mapsRepeatChildrenAndReplaysWithoutWritingTargetsAgain() {
        User integration;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            integration = createUser('mapok');
            assignPermission(integration.Id, 'Kusanya_Integration');
        }
        System.runAs(integration) {
            Form_Version__c version = mappedVersion(true);
            String instanceId = 'uuid:123e4567-e89b-12d3-a456-426614174007';
            String relayId = '20000000-0000-4000-8000-000000000007';
            Blob xml = Blob.valueOf(
                '<data><person><last>One</last></person><person><last>Two</last></person></data>'
            );
            String body = requestBody(
                    relayId,
                    String.valueOf(version.Id),
                    instanceId,
                    xml,
                    null
                )
                .replace('"schemaVersion":1', '"schemaVersion":2');
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'received',
                'RECEIVED'
            );
            Assert.areEqual(0, [SELECT COUNT() FROM Account]);
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'mapped',
                'MAPPED'
            );
            Submission__c submission = [
                SELECT Status__c, Mapped_Record_Id__c
                FROM Submission__c
            ];
            Assert.areEqual('Mapped', submission.Status__c);
            Account parent = [SELECT Id, Name FROM Account];
            Assert.areEqual(
                String.valueOf(parent.Id),
                submission.Mapped_Record_Id__c
            );
            Assert.areEqual('Synthetic mapping target', parent.Name);
            List<Contact> children = [
                SELECT AccountId, LastName
                FROM Contact
                ORDER BY LastName
            ];
            Assert.areEqual(2, children.size());
            Assert.areEqual('One', children[0].LastName);
            Assert.areEqual('Two', children[1].LastName);
            Assert.areEqual(parent.Id, children[0].AccountId);
            Assert.areEqual(parent.Id, children[1].AccountId);
            Integer beforeReplay = Limits.getDmlStatements();
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'mapped',
                'ALREADY_MAPPED'
            );
            Assert.areEqual(beforeReplay, Limits.getDmlStatements());
        }
    }

    @IsTest
    static void childWriteRefusalRollsBackParentAndKeepsRawEvidence() {
        User integration;
        System.runAs(new User(Id = UserInfo.getUserId())) {
            integration = createUser('mapbad');
            assignPermission(integration.Id, 'Kusanya_Integration');
        }
        System.runAs(integration) {
            Form_Version__c version = mappedVersion(false);
            String relayId = '20000000-0000-4000-8000-000000000008';
            String body = requestBody(
                    relayId,
                    String.valueOf(version.Id),
                    'uuid:123e4567-e89b-12d3-a456-426614174008',
                    Blob.valueOf(
                        '<data><person><last>One</last></person></data>'
                    ),
                    null
                )
                .replace('"schemaVersion":1', '"schemaVersion":2');
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'received',
                'RECEIVED'
            );
            assertOutcome(
                invoke('POST', 'application/json', body),
                relayId,
                'dead',
                'MAPPING_DML'
            );
            Assert.areEqual(0, [SELECT COUNT() FROM Account]);
            Assert.areEqual(0, [SELECT COUNT() FROM Contact]);
            Submission__c failed = [
                SELECT
                    Status__c,
                    Mapped_Record_Id__c,
                    Failed_Stage__c,
                    Raw_XML_Version__c
                FROM Submission__c
            ];
            Assert.areEqual('Failed', failed.Status__c);
            Assert.areEqual('mapping', failed.Failed_Stage__c);
            Assert.isNull(failed.Mapped_Record_Id__c);
            Assert.isNotNull(failed.Raw_XML_Version__c);
            Assert.areEqual(2, [SELECT COUNT() FROM Answer__c]);
        }
    }

    private static Form_Version__c mappedVersion(Boolean supplyLastName) {
        Form_Version__c version = draftVersion();
        Question__c repeat = new Question__c(
            Name = 'person',
            Form_Version__c = version.Id,
            Type__c = 'repeat',
            Repeat_Mode__c = 'open',
            Order__c = 1,
            Label__c = 'Person'
        );
        insert repeat;
        Question__c lastName = new Question__c(
            Name = 'last',
            Form_Version__c = version.Id,
            Type__c = 'text',
            Parent__c = repeat.Id,
            Order__c = 1,
            Label__c = 'Last name'
        );
        insert lastName;
        Mapping__c main = new Mapping__c(
            Name = 'Parent',
            Form_Version__c = version.Id,
            Kind__c = 'main',
            Target_Object__c = 'Account',
            Order__c = 1
        );
        insert main;
        Mapping__c child = new Mapping__c(
            Name = 'Child',
            Form_Version__c = version.Id,
            Kind__c = 'repeat',
            Target_Object__c = 'Contact',
            Order__c = 2,
            Repeat_Question__c = repeat.Id,
            Parent_Mapping__c = main.Id,
            Parent_Lookup_Field__c = 'AccountId'
        );
        insert child;
        insert new Field_Mapping__c(
            Mapping__c = main.Id,
            Target_Field__c = 'Name',
            Source_Kind__c = 'constant',
            Constant_Value__c = 'Synthetic mapping target'
        );
        if (supplyLastName) {
            insert new Field_Mapping__c(
                Mapping__c = child.Id,
                Target_Field__c = 'LastName',
                Source_Kind__c = 'question',
                Question__c = lastName.Id
            );
        }
        return publish(version);
    }

    private static Form_Version__c draftVersion() {
        Form__c form = new Form__c(Name = 'Submission receipt');
        insert form;
        Form_Version__c version = new Form_Version__c(
            Form__c = form.Id,
            Version_Number__c = 1
        );
        insert version;
        return version;
    }

    private static Form_Version__c publishedVersion() {
        return publish(draftVersion());
    }

    private static Form_Version__c publish(Form_Version__c version) {
        ContentVersion xml = createFile('receipt.xml', '<data/>');
        ContentVersion xlsx = createFile('receipt.xlsx', 'workbook');
        PublicationLifecycle.commitPublication(
            version.Id,
            '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            xml.Id,
            xlsx.Id,
            null
        );
        version.Status__c = 'Published';
        return version;
    }

    private static ContentVersion createFile(String path, String body) {
        ContentVersion version = new ContentVersion(
            Title = path.substring(0, path.lastIndexOf('.')),
            PathOnClient = path,
            VersionData = Blob.valueOf(body)
        );
        insert version;
        return version;
    }

    private static String requestBody(
        String relayId,
        String versionId,
        String instanceId,
        Blob xml,
        String channel
    ) {
        return JSON.serialize(
            new Map<String, Object>{
                'schemaVersion' => 1,
                'submissions' => new List<Object>{
                    requestItem(
                        relayId,
                        versionId,
                        instanceId,
                        xml,
                        channel == null ? 'phone' : channel
                    )
                }
            }
        );
    }

    private static Map<String, Object> requestItem(
        String relayId,
        String versionId,
        String instanceId,
        Blob xml,
        String channel
    ) {
        return new Map<String, Object>{
            'relayId' => relayId,
            'formVersionId' => versionId,
            'instanceId' => instanceId,
            'channel' => channel,
            'xmlSha256' => EncodingUtil.convertToHex(
                Crypto.generateDigest('SHA-256', xml)
            ),
            'rawXmlBase64' => EncodingUtil.base64Encode(xml)
        };
    }

    private static RestResponse invoke(
        String method,
        String contentType,
        String body
    ) {
        RestRequest request = new RestRequest();
        request.httpMethod = method;
        request.requestUri = '/services/apexrest/v1/submissions/ingest';
        if (contentType != null)
            request.addHeader('Content-Type', contentType);
        if (body != null)
            request.requestBody = Blob.valueOf(body);
        RestContext.request = request;
        RestContext.response = new RestResponse();
        SubmissionIngestResource.ingest();
        return RestContext.response;
    }

    private static void assertOutcome(
        RestResponse response,
        String relayId,
        String status,
        String code
    ) {
        Map<String, Object> envelope = (Map<String, Object>) JSON.deserializeUntyped(
            response.responseBody.toString()
        );
        Assert.areEqual(1, ((List<Object>) envelope.get('outcomes')).size());
        assertOutcomeAt(response, 0, relayId, status, code);
    }

    private static void assertOutcomeAt(
        RestResponse response,
        Integer index,
        String relayId,
        String status,
        String code
    ) {
        Map<String, Object> envelope = (Map<String, Object>) JSON.deserializeUntyped(
            response.responseBody.toString()
        );
        List<Object> outcomes = (List<Object>) envelope.get('outcomes');
        Assert.isTrue(outcomes.size() > index);
        Map<String, Object> outcome = (Map<String, Object>) outcomes[index];
        Assert.areEqual(relayId, outcome.get('relayId'));
        Assert.areEqual(status, outcome.get('status'));
        Assert.areEqual(code, outcome.get('code'));
    }

    private static User createUser(String marker) {
        Profile profile = [
            SELECT Id
            FROM Profile
            WHERE Name = 'Standard User'
            LIMIT 1
        ];
        String unique = marker + '.' + String.valueOf(DateTime.now().getTime());
        User user = new User(
            Alias = marker.left(8),
            Email = unique + '@example.invalid',
            EmailEncodingKey = 'UTF-8',
            LastName = 'Submission receipt ' + marker,
            LanguageLocaleKey = 'en_US',
            LocaleSidKey = 'en_US',
            ProfileId = profile.Id,
            TimeZoneSidKey = 'Africa/Nairobi',
            Username = unique + '@example.invalid'
        );
        insert user;
        return user;
    }

    private static void assignPermission(Id userId, String developerName) {
        PermissionSet permission = [
            SELECT Id
            FROM PermissionSet
            WHERE Name = :developerName
            LIMIT 1
        ];
        insert new PermissionSetAssignment(
            AssigneeId = userId,
            PermissionSetId = permission.Id
        );
    }
}
